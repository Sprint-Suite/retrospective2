// THROWAWAY Konva feasibility spike. Not production code.
/* global Konva */
"use strict";

const BOARD_W = 1600;
const COL_W = BOARD_W / 4;
const HEADER_H = 56;
const NOTE_W = 180;
const NOTE_H = 130;
const BASE_FONT = 18;
const MIN_PX_FONT = 12;
const COLS = ["Keep Doing", "Stop Doing", "Start Doing", "Actions"];
const COLOURS = ["#ffd966", "#9fd3a8", "#9cc7f0", "#f4a6a6", "#c9b2f0", "#ffbf80", "#a7e3e0", "#f0c2e0", "#d4e88a", "#e5c49a"];
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const MODE = new URLSearchParams(location.search).get("mode") || "fake";
const dur = (s) => (REDUCED ? 0.001 : s);

const container = document.getElementById("board");
const stage = new Konva.Stage({ container: "board", width: container.clientWidth, height: container.clientHeight });
const bgLayer = new Konva.Layer({ listening: false });
const notesLayer = new Konva.Layer();
const dragLayer = new Konva.Layer();
stage.add(bgLayer, notesLayer, dragLayer);

const view = { fitScale: 1, zoom: 1, x: 0, y: 0 };
let boardH = 1200;
let nextId = 1;
const notes = new Map();

// ---------- background columns ----------
const colRects = COLS.map((title, i) => {
  const g = new Konva.Group({ x: i * COL_W });
  const rect = new Konva.Rect({ width: COL_W, height: boardH, fill: "#fff", stroke: "#c8ccd8", strokeWidth: 1 });
  g.add(rect, new Konva.Text({ text: title, x: 14, y: 16, fontSize: 22, fontStyle: "bold", fill: "#1f2433" }));
  bgLayer.add(g);
  return rect;
});
function highlightColumn(idx) {
  colRects.forEach((r, i) => r.fill(i === idx ? "#fff7d6" : "#fff"));
  bgLayer.batchDraw();
}
const columnAt = (x) => Math.max(0, Math.min(3, Math.floor(x / COL_W)));

// ---------- view ----------
function scale() {
  return view.fitScale * view.zoom;
}
function applyView() {
  const s = scale();
  const maxY = Math.max(0, boardH * s - stage.height());
  const maxX = Math.max(0, BOARD_W * s - stage.width());
  view.y = Math.min(Math.max(view.y, 0), maxY);
  view.x = Math.min(Math.max(view.x, 0), maxX);
  for (const l of [bgLayer, notesLayer, dragLayer]) {
    l.scale({ x: s, y: s });
    l.position({ x: -view.x, y: -view.y });
  }
  stage.batchDraw();
  updateStats();
  if (window.slider) slider.value = String(view.zoom);
}
function computeFit() {
  stage.size({ width: container.clientWidth, height: container.clientHeight });
  const minScale = MIN_PX_FONT / BASE_FONT;
  view.fitScale = Math.max(stage.width() / BOARD_W, minScale);
}
const ZMIN = 0.5, ZMAX = 3;
function zoomAt(z, px = stage.width() / 2, py = stage.height() / 2) {
  z = Math.min(ZMAX, Math.max(ZMIN, z));
  const bx = (px + view.x) / scale();
  const by = (py + view.y) / scale();
  view.zoom = z;
  view.x = bx * scale() - px;
  view.y = by * scale() - py;
  applyView();
  slider.value = String(z);
}
function animateView(target) {
  if (REDUCED) {
    Object.assign(view, target);
    return applyView();
  }
  const from = { ...view };
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 350);
    const e = 1 - Math.pow(1 - k, 3);
    for (const key of Object.keys(target)) view[key] = from[key] + (target[key] - from[key]) * e;
    applyView();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
container.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (e.ctrlKey) {
      const b = container.getBoundingClientRect();
      return zoomAt(view.zoom * Math.exp(-e.deltaY * 0.002), e.clientX - b.left, e.clientY - b.top);
    }
    if (e.shiftKey) view.x += e.deltaY;
    else view.y += e.deltaY;
    applyView();
  },
  { passive: false }
);

// ---------- notes ----------
function fontFor(w, h) {
  return BASE_FONT * Math.min(w / NOTE_W, h / NOTE_H);
}
function createNote({ x, y, text = "", colour, w = NOTE_W, h = NOTE_H }) {
  const id = nextId++;
  const group = new Konva.Group({ x, y, draggable: true, id: `n${id}` });
  const rect = new Konva.Rect({
    width: w, height: h, fill: colour, cornerRadius: 4,
    shadowColor: "#000", shadowBlur: 4, shadowOpacity: 0.18, shadowOffsetY: 2,
    shadowForStrokeEnabled: false, perfectDrawEnabled: false,
  });
  const label = new Konva.Text({ x: 10, y: 22, text: `#${id}`, fontSize: 11, fill: "#0006", listening: false });
  const body = new Konva.Text({
    x: 10, y: 10, width: w - 20, height: h - 20, text, fontSize: fontFor(w, h),
    fontFamily: "system-ui, sans-serif", lineHeight: 1.25, wrap: "word", ellipsis: true,
    fill: "#1f2433", listening: false, perfectDrawEnabled: false,
  });
  label.y(h - 16);
  group.add(rect, body, label);
  const note = { id, group, rect, body, label, created: id, remote: null };
  notes.set(id, note);
  if (MODE === "plain") rect.shadowEnabled(false);
  if (MODE === "fake") {
    rect.shadowEnabled(false);
    const fake = new Konva.Rect({ x: 1, y: 3, width: w, height: h, fill: "rgba(0,0,0,0.14)", cornerRadius: 5, listening: false, name: "fake" });
    group.add(fake);
    fake.moveToBottom();
  }
  notesLayer.add(group);
  wireNote(note);
  growBoard();
  return note;
}
function setNoteSize(note, w, h) {
  note.rect.size({ width: w, height: h });
  note.body.setAttrs({ width: w - 20, height: h - 20, fontSize: fontFor(w, h) });
  note.label.y(h - 16);
  const fake = note.group.findOne(".fake");
  if (fake) fake.size({ width: w, height: h });
}
function wireNote(note) {
  const g = note.group;
  g.on("dragstart", () => {
    tidyUndo = null;
    g.moveTo(dragLayer);
    if (MODE === "fake") note.rect.shadowEnabled(true);
    note.rect.to({ shadowBlur: 22, shadowOpacity: 0.32, shadowOffsetY: 10, duration: dur(0.15) });
    g.to({ scaleX: 1.05, scaleY: 1.05, rotation: 2.5, duration: dur(0.15) });
  });
  g.on("dragmove", () => highlightColumn(columnAt(g.x() + note.rect.width() / 2)));
  g.on("dragend", () => {
    highlightColumn(-1);
    note.rect.to({ shadowBlur: 4, shadowOpacity: 0.18, shadowOffsetY: 2, duration: dur(0.25) });
    g.to({
      scaleX: 1, scaleY: 1, rotation: 0, duration: dur(0.25), easing: Konva.Easings.BackEaseOut,
      onFinish: () => { g.moveTo(notesLayer); if (MODE === "fake") note.rect.shadowEnabled(false); growBoard(); },
    });
  });
  g.on("click tap", (e) => { e.cancelBubble = true; select(note); });
  g.on("dblclick dbltap", () => editNote(note));
}

// ---------- resize ----------
const tr = new Konva.Transformer({
  rotateEnabled: false, keepRatio: false, ignoreStroke: true, anchorSize: 12,
  enabledAnchors: ["top-left", "top-right", "bottom-left", "bottom-right", "middle-right", "bottom-center"],
  boundBoxFunc: (oldBox, box) => (box.width < 120 || box.height < 90 ? oldBox : box),
});
notesLayer.add(tr);
let selected = null;
function select(note) {
  selected = note;
  tr.nodes(note ? [note.group] : []);
  tr.moveToTop();
  notesLayer.batchDraw();
}
stage.on("click tap", (e) => { if (e.target === stage) select(null); });
let pan = null;
stage.on("mousedown touchstart", (e) => {
  if (ghost || e.target !== stage) return;
  const p = stage.getPointerPosition();
  pan = { px: p.x, py: p.y, vx: view.x, vy: view.y };
  container.style.cursor = "grabbing";
});
stage.on("mousemove touchmove", () => {
  if (!pan) return;
  const p = stage.getPointerPosition();
  view.x = pan.vx - (p.x - pan.px);
  view.y = pan.vy - (p.y - pan.py);
  applyView();
});
window.addEventListener("mouseup", () => { pan = null; container.style.cursor = "grab"; });
window.addEventListener("touchend", () => { pan = null; });
container.style.cursor = "grab";
tr.on("transform", () => {
  const g = tr.nodes()[0];
  const note = selected;
  if (!g || !note) return;
  const w = note.rect.width() * g.scaleX();
  const h = note.rect.height() * g.scaleY();
  g.scale({ x: 1, y: 1 });
  setNoteSize(note, w, h);
});

// ---------- text editing overlay ----------
function editNote(note) {
  select(null);
  const s = scale();
  const box = container.getBoundingClientRect();
  const pos = note.group.getAbsolutePosition();
  const ta = document.createElement("textarea");
  ta.className = "note-editor";
  ta.value = note.body.text();
  Object.assign(ta.style, {
    left: `${pos.x + 10 * s}px`, top: `${pos.y + 10 * s}px`,
    width: `${(note.rect.width() - 20) * s}px`, height: `${(note.rect.height() - 20) * s}px`,
    fontSize: `${note.body.fontSize() * s}px`,
  });
  container.appendChild(ta);
  note.body.visible(false);
  notesLayer.batchDraw();
  ta.focus();
  window.spikeOverlay = { ta, note, box };
  const commit = () => {
    note.body.text(ta.value.slice(0, 500));
    note.body.visible(true);
    ta.remove();
    notesLayer.batchDraw();
  };
  ta.addEventListener("blur", commit, { once: true });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.ctrlKey) ta.blur();
    if (e.key === "Escape") { e.stopPropagation(); ta.blur(); }
  });
}
// Measures overlay alignment against the painted text box, in CSS px.
window.spikeMeasureOverlay = () => {
  const o = window.spikeOverlay;
  if (!o || !o.ta.isConnected) return null;
  const r = o.ta.getBoundingClientRect();
  const b = container.getBoundingClientRect();
  const t = o.note.body.getClientRect();
  return {
    dx: Math.abs(r.left - b.left - t.x), dy: Math.abs(r.top - b.top - t.y),
    dw: Math.abs(r.width - t.width), dh: Math.abs(r.height - t.height),
    fontPx: parseFloat(o.ta.style.fontSize),
  };
};

// ---------- note tool (ghost follows pointer) ----------
let ghost = null;
const myColour = COLOURS[0];
document.getElementById("tool-note").onclick = (e) => {
  e.currentTarget.classList.toggle("on");
  if (ghost) { ghost.destroy(); ghost = null; dragLayer.batchDraw(); return; }
  ghost = new Konva.Rect({ width: NOTE_W, height: NOTE_H, fill: myColour, opacity: 0.85, rotation: 3, cornerRadius: 4, listening: false, shadowBlur: 18, shadowOpacity: 0.3 });
  dragLayer.add(ghost);
};
const boardPoint = () => {
  const p = stage.getPointerPosition();
  return p && { x: (p.x + view.x) / scale(), y: (p.y + view.y) / scale() };
};
stage.on("mousemove touchmove", () => {
  if (!ghost) return;
  const p = boardPoint();
  ghost.position({ x: p.x - NOTE_W / 2, y: p.y - NOTE_H / 2 });
  highlightColumn(columnAt(p.x));
});
stage.on("mousedown tap", () => {
  if (!ghost) return;
  const p = boardPoint();
  ghost.destroy();
  ghost = null;
  highlightColumn(-1);
  document.getElementById("tool-note").classList.remove("on");
  const note = createNote({ x: p.x - NOTE_W / 2, y: Math.max(HEADER_H, p.y - NOTE_H / 2), colour: myColour });
  note.group.scale({ x: 0.6, y: 0.6 });
  note.group.to({ scaleX: 1, scaleY: 1, duration: dur(0.2), easing: Konva.Easings.BackEaseOut, onFinish: () => editNote(note) });
});

// ---------- board growth ----------
function growBoard() {
  let bottom = 0;
  for (const n of notes.values()) bottom = Math.max(bottom, n.group.y() + n.rect.height());
  const h = Math.max(1200, bottom + 300);
  if (h === boardH) return;
  boardH = h;
  colRects.forEach((r) => r.height(boardH));
  bgLayer.batchDraw();
}

// ---------- tidy ----------
let tidyUndo = null;
function tidy() {
  const byCol = [[], [], [], []];
  for (const n of notes.values()) byCol[columnAt(n.group.x() + n.rect.width() / 2)].push(n);
  tidyUndo = [...notes.values()].map((n) => ({ n, x: n.group.x(), y: n.group.y(), w: n.rect.width(), h: n.rect.height() }));
  const gap = 12;
  const perRow = Math.floor((COL_W - gap) / (NOTE_W + gap));
  let i = 0;
  byCol.forEach((list, c) => {
    list.sort((a, b) => a.created - b.created).forEach((n, k) => {
      const x = c * COL_W + gap + (k % perRow) * (NOTE_W + gap);
      const y = HEADER_H + gap + Math.floor(k / perRow) * (NOTE_H + gap);
      setNoteSize(n, NOTE_W, NOTE_H);
      setTimeout(() => n.group.to({ x, y, duration: dur(0.45), easing: Konva.Easings.EaseInOut }), REDUCED ? 0 : i++ * 6);
    });
  });
  setTimeout(growBoard, REDUCED ? 0 : 500 + i * 6);
  document.getElementById("tidy").textContent = "Undo tidy";
}
function undoTidy() {
  for (const u of tidyUndo) {
    setNoteSize(u.n, u.w, u.h);
    u.n.group.to({ x: u.x, y: u.y, duration: dur(0.45), easing: Konva.Easings.EaseInOut });
  }
  tidyUndo = null;
}
document.getElementById("tidy").onclick = (e) => {
  if (tidyUndo) undoTidy(); else tidy();
  if (!tidyUndo) e.currentTarget.textContent = "Tidy";
};

// ---------- simulated remote draggers (network updates at 15 Hz, interpolated per frame) ----------
let remoteOn = false;
const draggers = [];
function startRemote() {
  const pool = [...notes.values()];
  for (let i = 0; i < 10 && pool.length; i++) {
    const note = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    note.rect.stroke(COLOURS[(i + 1) % COLOURS.length]);
    note.rect.strokeWidth(4);
    note.group.draggable(false);
    note.remote = { tx: note.group.x(), ty: note.group.y() };
    const timer = setInterval(() => {
      note.remote.tx = Math.min(BOARD_W - NOTE_W, Math.max(0, note.remote.tx + (Math.random() - 0.5) * 160));
      note.remote.ty = Math.min(boardH - NOTE_H, Math.max(HEADER_H, note.remote.ty + (Math.random() - 0.5) * 160));
    }, 1000 / 15);
    draggers.push({ note, timer });
  }
}
function stopRemote() {
  for (const d of draggers) {
    clearInterval(d.timer);
    d.note.rect.strokeWidth(0);
    d.note.group.draggable(true);
    d.note.remote = null;
  }
  draggers.length = 0;
}
new Konva.Animation(() => {
  if (!draggers.length) return false;
  for (const { note } of draggers) {
    const g = note.group;
    g.x(g.x() + (note.remote.tx - g.x()) * 0.2);
    g.y(g.y() + (note.remote.ty - g.y()) * 0.2);
  }
  return true;
}, notesLayer).start();
document.getElementById("remote").onclick = (e) => {
  remoteOn = !remoteOn;
  if (remoteOn) startRemote(); else stopRemote();
  e.currentTarget.textContent = remoteOn ? "Stop simulated draggers" : "Start 10 simulated draggers";
};

// ---------- fill ----------
const SAMPLE = ["Deploys keep failing on Fridays", "Pairing on reviews worked well", "Stand-ups run long", "More demos to stakeholders", "Flaky e2e tests", "Great teamwork on the outage 🎉", "Clarify acceptance criteria earlier", "日本語のテキストも表示できる"];
function fill(count) {
  while (notes.size < count) {
    const c = notes.size % 4;
    createNote({
      x: c * COL_W + 10 + Math.random() * (COL_W - NOTE_W - 20),
      y: HEADER_H + Math.random() * 2400,
      text: SAMPLE[notes.size % SAMPLE.length],
      colour: COLOURS[notes.size % COLOURS.length],
    });
  }
  notesLayer.batchDraw();
}
document.getElementById("fill").onclick = () => { fill(300); updateStats(); };

// ---------- zoom buttons ----------
const setZoom = (z) => { zoomAt(z); };
const slider = document.getElementById("zoom");
window.slider = slider;
slider.addEventListener("input", () => zoomAt(parseFloat(slider.value)));
document.getElementById("z50").onclick = () => setZoom(0.5);
document.getElementById("z100").onclick = () => setZoom(1);
document.getElementById("z200").onclick = () => setZoom(2);
document.getElementById("fit").onclick = () => animateView({ zoom: 1, x: 0 });
[0, 1, 2, 3].forEach((c) => {
  document.getElementById(`f${c}`).onclick = () => {
    const margin = 120;
    const z = stage.width() / (COL_W + 2 * margin) / view.fitScale;
    animateView({ zoom: z, x: (c * COL_W - margin) * view.fitScale * z, y: 0 });
  };
});
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && (e.key === "=" || e.key === "+")) { e.preventDefault(); return zoomAt(view.zoom * 1.2); }
  if (e.ctrlKey && e.key === "-") { e.preventDefault(); return zoomAt(view.zoom / 1.2); }
  if (e.ctrlKey && e.key === "0") { e.preventDefault(); return animateView({ zoom: 1, x: 0 }); }
  if (e.key === "Escape" && document.activeElement.tagName !== "TEXTAREA") animateView({ zoom: 1, x: 0 });
});

// ---------- fps + stats ----------
const fpsEl = document.getElementById("fps");
let frames = 0;
let last = performance.now();
window.spikeFps = 0;
(function tick(now) {
  frames++;
  if (now - last >= 1000) {
    window.spikeFps = Math.round((frames * 1000) / (now - last));
    fpsEl.textContent = `${window.spikeFps} fps`;
    frames = 0;
    last = now;
  }
  requestAnimationFrame(tick);
})(performance.now());
function updateStats() {
  const px = (BASE_FONT * scale()).toFixed(1);
  document.getElementById("stats").textContent = `Notes: ${notes.size} · scale ${scale().toFixed(2)} · standard note text ${px}px · reduced motion: ${REDUCED}`;
}

// ---------- boot ----------
window.addEventListener("resize", () => { computeFit(); applyView(); });
computeFit();
fill(12);
applyView();
window.spike = { notes, fill: (n) => { fill(n); updateStats(); }, tidy, startRemote, stopRemote, setZoom: (z) => { view.zoom = z; applyView(); }, editNote, scale };
