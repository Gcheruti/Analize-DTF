// Lente: mostra a arte de perto, com problemas marcados, antes e depois e a cor de cada pixel.

const $ = (id) => document.getElementById(id);
const canvas = $('lensCanvas');
const g = canvas.getContext('2d');
const MAX_ZOOM = 32;

let art = null; // { after, before, crop, scale, problems }; scale leva o original ao tamanho de after
let view = 'after';
let zoom = 1;
let pan = { x: 0, y: 0 };
let split = 0.5;
let probe = null; // pixel inspecionado
let checker;

const size = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });
const fitZoom = () => Math.min((size().w - 24) / art.after.width, (size().h - 24) / art.after.height, MAX_ZOOM);

function center() {
  const { w, h } = size();
  pan = { x: (w - art.after.width * zoom) / 2, y: (h - art.after.height * zoom) / 2 };
}

/** Muda o zoom mantendo parado o ponto (x, y) da tela. */
function zoomTo(z, x = size().w / 2, y = size().h / 2) {
  const next = Math.max(Math.min(fitZoom(), 1) / 2, Math.min(MAX_ZOOM, z));
  pan = { x: x - ((x - pan.x) * next) / zoom, y: y - ((y - pan.y) * next) / zoom };
  zoom = next;
  draw();
}

function background(w, h) {
  const kind = $('lensBg').value;
  if (kind !== 'checker') {
    g.fillStyle = kind === 'custom' ? $('lensBgColor').value : kind;
  } else {
    if (!checker) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 20;
      const t = tile.getContext('2d');
      t.fillStyle = '#ffffff';
      t.fillRect(0, 0, 20, 20);
      t.fillStyle = '#d5dfe3';
      t.fillRect(0, 0, 10, 10);
      t.fillRect(10, 10, 10, 10);
      checker = g.createPattern(tile, 'repeat');
    }
    g.fillStyle = checker;
  }
  g.fillRect(0, 0, w, h);
}

function draw() {
  if (!art || !$('lens').open) return;
  const { w, h } = size();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  background(w, h);
  g.imageSmoothingEnabled = zoom < 2;
  g.imageSmoothingQuality = 'high';
  const put = (img, dx = 0, dy = 0, s = 1) =>
    g.drawImage(img, pan.x + dx * zoom, pan.y + dy * zoom, img.width * zoom * s, img.height * zoom * s);

  if (view === 'problems') {
    g.globalAlpha = 0.25; // a arte fica apagada, para as marcas aparecerem
    put(art.after);
    g.globalAlpha = 1;
    put(art.problems.semi, 0, 0, art.scale);
    // Com a arte reduzida, engrossa a marca de traço fino para ela não sumir.
    const r = Math.max(0, 1 / zoom - 0.5);
    for (const dx of [-r, 0, r]) for (const dy of [-r, 0, r]) put(art.problems.fine, dx, dy, art.scale);
  } else if (view === 'compare') {
    const x = Math.round(w * split);
    for (const [from, to, img, dx, dy, s] of [
      [0, x, art.before, -art.crop.x * art.scale, -art.crop.y * art.scale, art.scale],
      [x, w, art.after, 0, 0, 1],
    ]) {
      g.save();
      g.beginPath();
      g.rect(from, 0, to - from, h);
      g.clip();
      put(img, dx, dy, s);
      g.restore();
    }
    g.fillStyle = '#101719';
    g.fillRect(x - 2, 0, 4, h);
  } else put(art.after);

  if (probe && zoom >= 6) {
    g.strokeStyle = '#1473e6';
    g.lineWidth = 2;
    g.strokeRect(pan.x + probe.x * zoom, pan.y + probe.y * zoom, zoom, zoom);
  }
  $('lensZoom').textContent = `${Math.round(zoom * 100)}%`;
}

function inspect(clientX, clientY) {
  const box = canvas.getBoundingClientRect();
  const sx = clientX - box.left;
  const x = Math.floor((sx - pan.x) / zoom);
  const y = Math.floor((clientY - box.top - pan.y) / zoom);
  const before = view === 'compare' && sx < box.width * split;
  const img = before ? art.before : art.after;
  const px = before ? Math.floor(x / art.scale) + art.crop.x : x;
  const py = before ? Math.floor(y / art.scale) + art.crop.y : y;
  const inside = px >= 0 && py >= 0 && px < img.width && py < img.height;
  probe = inside ? { x, y } : null;
  if (inside) {
    const [r, gg, b, a] = img.getContext('2d').getImageData(px, py, 1, 1).data;
    $('lensPixel').textContent = `Pixel ${x}, ${y}: R ${r}, G ${gg}, B ${b}, opacidade ${Math.round((a / 255) * 100)}%`;
  } else $('lensPixel').textContent = 'Toque na arte para ver a cor e a opacidade do pixel.';
  draw();
}

function setView(next) {
  view = next;
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === view);
  $('lensKeys').hidden = view !== 'problems';
  $('lensSplit').hidden = view !== 'compare';
  probe = null;
  draw();
}

/**
 * Abre a lente. `problems` traz dois canvas com as marcas, do tamanho da arte.
 * `found` diz quais problemas existem, para a legenda só falar deles.
 */
export function openLens(data, title, startView, found) {
  $('keyFine').hidden = !found.fine;
  $('keyFine').textContent = `Fino demais: menos de ${found.mm} mm, pode não fixar`;
  $('keySemi').hidden = !found.semi;
  $('keyNone').hidden = found.fine || found.semi;
  art = data;
  $('lensTitle').textContent = title;
  $('lensPixel').textContent = 'Toque na arte para ver a cor e a opacidade do pixel.';
  if (!$('lens').open) $('lens').showModal();
  setView(startView);
  zoom = fitZoom();
  center();
  draw();
}

/** Troca só as marcas, por exemplo quando a cor de destaque muda. */
export function setProblems(problems) {
  if (!art) return;
  art.problems = problems;
  draw();
}

/* ---------- gestos ---------- */

const fingers = new Map();
let gesture = null;

function startGesture() {
  const pts = [...fingers.values()];
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  const gap = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
  return { mid, gap };
}

let moved = 0;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  if (!fingers.size) moved = 0;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gesture = startGesture();
});
canvas.addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) {
    if (e.pointerType === 'mouse') inspect(e.clientX, e.clientY);
    return;
  }
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const now = startGesture();
  moved += Math.hypot(now.mid.x - gesture.mid.x, now.mid.y - gesture.mid.y);
  pan.x += now.mid.x - gesture.mid.x;
  pan.y += now.mid.y - gesture.mid.y;
  if (gesture.gap && now.gap) {
    const box = canvas.getBoundingClientRect();
    zoomTo((zoom * now.gap) / gesture.gap, now.mid.x - box.left, now.mid.y - box.top);
  }
  gesture = now;
  draw();
});
const lift = (e) => {
  if (!fingers.delete(e.pointerId)) return;
  if (fingers.size) gesture = startGesture();
  else if (e.type === 'pointerup' && moved < 6) inspect(e.clientX, e.clientY);
};
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift);
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const box = canvas.getBoundingClientRect();
    zoomTo(zoom * Math.exp(-e.deltaY / 400), e.clientX - box.left, e.clientY - box.top);
  },
  { passive: false },
);
canvas.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
  if (!step) return;
  e.preventDefault();
  pan.x += step[0];
  pan.y += step[1];
  draw();
});

/* ---------- controles ---------- */

for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
for (const b of document.querySelectorAll('[data-zoom]')) {
  b.addEventListener('click', () => {
    if (b.dataset.zoom === 'fit') {
      zoom = fitZoom();
      center();
      draw();
    } else zoomTo(Number(b.dataset.zoom));
  });
}
$('lensIn').addEventListener('click', () => zoomTo(zoom * 1.6));
$('lensOut').addEventListener('click', () => zoomTo(zoom / 1.6));
$('lensClose').addEventListener('click', () => $('lens').close());
$('lens').addEventListener('close', () => (art = null));
$('lensBg').addEventListener('change', () => {
  $('lensBgColor').hidden = $('lensBg').value !== 'custom';
  draw();
});
$('lensBgColor').addEventListener('input', draw);
$('lensSplit').addEventListener('input', () => {
  split = Number($('lensSplit').value) / 100;
  draw();
});
new ResizeObserver(draw).observe(canvas);
