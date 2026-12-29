// A arte aberta para retoque: zoom, seleção, corte e pincéis em cima dos pixels dela.
// Os retoques vão para quem abriu a arte (`host`), que os guarda e desfaz.

import * as pixels from './retouch.js';

const $ = (id) => document.getElementById(id);
const canvas = $('artCanvas');
const g = canvas.getContext('2d');
const MAX_ZOOM = 32;
const PRESSURE_MIN = 0.15;

export const LABELS = {
  brush: 'Pincel', eraser: 'Borracha', clone: 'Carimbo', heal: 'Recuperação', blur: 'Desfoque', sharpen: 'Nitidez', smudge: 'Borrar',
  dodge: 'Clarear', burn: 'Escurecer', sat: 'Saturar', desat: 'Dessaturar', fill: 'Preencher', clear: 'Apagar seleção', crop: 'Cortar',
  gauss: 'Desfoque gaussiano', motion: 'Desfoque de movimento', zoom: 'Desfoque de zoom',
};
export const ART_TOOLS = ['select', 'crop', 'heal', 'brush', 'clone', 'eraser', 'bucket', 'focus', 'tone'];
const STROKES = ['heal', 'brush', 'clone', 'eraser', 'focus', 'tone'];

let host;
let art = null; // { canvas, width, height, name }
let zoom = 1;
let pan = { x: 0, y: 0 };
let tool = 'brush';
let sel = null;
let ants = null; // bordas da seleção
let draft = null; // forma sendo desenhada, em pontos da arte
let crop = null;
let source = null; // origem do carimbo
let offset = null;
let placing = false; // o próximo toque define a origem
let stroke = null;
let trail = null; // caminho da recuperação, mostrado até ela ser calculada
let mouse = null;

/** Opções de cada ferramenta. O tamanho nulo é escolhido conforme a arte. */
const options = {
  kind: { select: 'rect', focus: 'blur', tone: 'dodge' },
  mode: 'new',
  size: { heal: null, brush: null, clone: null, eraser: null, focus: null, tone: null },
  hard: { heal: 0.8, brush: 1, clone: 0.8, eraser: 1, focus: 0.4, tone: 0.2 },
  opacity: { brush: 1, clone: 1, eraser: 1, bucket: 1, focus: 0.7, tone: 0.4 },
  tolerance: 32,
  contiguous: true,
  aligned: true,
  keep: true,
  range: 'mid',
  ratio: '',
};
export const colors = { front: '#000000', back: '#ffffff' };

const size = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });
const phone = () => matchMedia('(max-width: 760px)').matches;
const active = () => (host.panning() ? 'hand' : tool);
export const isOpen = () => Boolean(art);
export const zoomPercent = () => Math.round(zoom * 100);
/** Onde a arte está na tela, para as réguas. */
export const place = () => {
  const box = canvas.getBoundingClientRect();
  return { left: box.left + pan.x, top: box.top + pan.y, zoom };
};
export const selection = () => sel;

/* ---------- vista ---------- */

export function fit() {
  const { w, h } = size();
  const room = phone() ? 16 : 56;
  zoom = Math.min((w - room) / art.width, (h - room) / art.height, 4);
  pan = { x: (w - art.width * zoom) / 2, y: (h - art.height * zoom) / 2 };
  changed();
}

export function setZoom(z, x = size().w / 2, y = size().h / 2) {
  const next = Math.max(0.02, Math.min(MAX_ZOOM, z));
  pan = { x: x - ((x - pan.x) * next) / zoom, y: y - ((y - pan.y) * next) / zoom };
  zoom = next;
  changed();
}
export const zoomBy = (k) => setZoom(zoom * k);

function changed() {
  draw();
  host.moved();
}

let queued = false;
export function draw() {
  if (queued || !art) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (art) paint();
  });
}

let checker;
function backdrop() {
  const color = host.ground();
  if (color) return color;
  if (!checker) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 16;
    const t = tile.getContext('2d');
    t.fillStyle = '#ffffff';
    t.fillRect(0, 0, 16, 16);
    t.fillStyle = '#cfcfcf';
    t.fillRect(0, 0, 8, 8);
    t.fillRect(8, 8, 8, 8);
    checker = g.createPattern(tile, 'repeat');
  }
  return checker;
}

/** Linha visível sobre qualquer cor: escura embaixo, clara em cima. */
function twoTone(draw, dash = []) {
  g.setLineDash([]);
  g.strokeStyle = '#000b';
  g.lineWidth = 2.5;
  draw();
  g.setLineDash(dash);
  g.strokeStyle = '#fff';
  g.lineWidth = 1;
  draw();
  g.setLineDash([]);
}

const toScreen = ([x, y]) => [pan.x + x * zoom, pan.y + y * zoom];

function paint() {
  const { w, h } = size();
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  const [aw, ah] = [art.width * zoom, art.height * zoom];
  g.fillStyle = backdrop();
  g.fillRect(pan.x, pan.y, aw, ah);
  g.imageSmoothingEnabled = zoom < 3;
  g.imageSmoothingQuality = 'high';
  g.drawImage(art.canvas, pan.x, pan.y, aw, ah);
  if (trail) drawTrail();
  if (crop) drawCrop(w, h);
  if (ants) drawAnts();
  if (draft) drawDraft();
  if (tool === 'clone' && source) drawSource();
  if (mouse && STROKES.includes(active()) && !placing) {
    twoTone(() => {
      g.beginPath();
      g.arc(mouse.x, mouse.y, Math.max(1, (brushSize() * zoom) / 2), 0, 2 * Math.PI);
      g.stroke();
    });
  }
}

function drawTrail() {
  g.strokeStyle = '#ff3b6ba0';
  g.lineCap = g.lineJoin = 'round';
  g.lineWidth = brushSize() * zoom;
  g.beginPath();
  for (const p of trail) g.lineTo(...toScreen(p));
  if (trail.length === 1) g.lineTo(...toScreen([trail[0][0] + 0.01, trail[0][1]]));
  g.stroke();
  g.lineCap = g.lineJoin = 'miter';
}

let march = 0;
function drawAnts() {
  g.beginPath();
  for (let i = 0; i < ants.length; i += 4) {
    g.moveTo(pan.x + ants[i] * zoom, pan.y + ants[i + 1] * zoom);
    g.lineTo(pan.x + ants[i + 2] * zoom, pan.y + ants[i + 3] * zoom);
  }
  g.lineWidth = 1.2;
  g.strokeStyle = '#000';
  g.stroke();
  g.strokeStyle = '#fff';
  g.setLineDash([5, 5]);
  g.lineDashOffset = -march;
  g.stroke();
  g.setLineDash([]);
  g.lineDashOffset = 0;
}
// A borda da seleção anda, para não se confundir com a arte. Seleções muito recortadas ficam paradas.
setInterval(() => {
  if (!art || !ants || ants.length > 24000 || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  march = (march + 1) % 10;
  draw();
}, 120);

function drawDraft() {
  const kind = options.kind.select;
  const points = draft.map(toScreen);
  twoTone(() => {
    g.beginPath();
    if (kind === 'lasso') {
      for (const p of points) g.lineTo(...p);
      g.closePath();
    } else {
      const [[ax, ay], [bx, by]] = [points[0], points.at(-1)];
      if (kind === 'rect') g.rect(ax, ay, bx - ax, by - ay);
      else g.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2, 0, 0, 2 * Math.PI);
    }
    g.stroke();
  }, [5, 4]);
}

function drawSource() {
  const at = stroke && offset && mouse ? [(mouse.x - pan.x) / zoom + offset.dx, (mouse.y - pan.y) / zoom + offset.dy] : [source.x, source.y];
  const [x, y] = toScreen(at);
  twoTone(() => {
    g.beginPath();
    g.moveTo(x - 9, y);
    g.lineTo(x + 9, y);
    g.moveTo(x, y - 9);
    g.lineTo(x, y + 9);
    g.stroke();
  });
}

/* ---------- corte ---------- */

function drawCrop(w, h) {
  const [x, y] = toScreen([crop.x, crop.y]);
  const [cw, ch] = [crop.w * zoom, crop.h * zoom];
  g.fillStyle = '#000000a0';
  g.beginPath();
  g.rect(0, 0, w, h);
  g.rect(x, y, cw, ch);
  g.fill('evenodd');
  g.strokeStyle = '#ffffff70';
  g.lineWidth = 1;
  g.beginPath();
  for (const k of [1 / 3, 2 / 3]) {
    g.moveTo(x + cw * k, y);
    g.lineTo(x + cw * k, y + ch);
    g.moveTo(x, y + ch * k);
    g.lineTo(x + cw, y + ch * k);
  }
  g.stroke();
  twoTone(() => g.strokeRect(x, y, cw, ch));
  g.fillStyle = '#fff';
  g.strokeStyle = '#000';
  for (const [hx, hy] of handles()) {
    const [sx, sy] = toScreen([crop.x + crop.w * hx, crop.y + crop.h * hy]);
    g.fillRect(sx - 5, sy - 5, 10, 10);
    g.strokeRect(sx - 5, sy - 5, 10, 10);
  }
}
const handles = () => [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
const ratioOf = () => (options.ratio === 'art' ? art.width / art.height : Number(options.ratio) || 0);

function startCrop() {
  const box = sel ?? art.box();
  crop = { x: box.x, y: box.y, w: box.w, h: box.h };
  holdRatio([1, 1]);
  crop.x += (box.w - crop.w) / 2;
  crop.y += (box.h - crop.h) / 2;
  draw();
}

/** Mantém a proporção pedida, com o canto oposto ao arrastado parado, sem sair da arte. */
function holdRatio([hx, hy]) {
  const r = ratioOf();
  if (r) {
    const right = crop.x + crop.w;
    const bottom = crop.y + crop.h;
    if (hy === 0.5 || (hx !== 0.5 && crop.w / crop.h <= r)) crop.h = crop.w / r;
    else crop.w = crop.h * r;
    const over = Math.max(crop.w / (hx === 0 ? right : art.width - crop.x), crop.h / (hy === 0 ? bottom : art.height - crop.y), 1);
    crop.w /= over;
    crop.h /= over;
    if (hx === 0) crop.x = right - crop.w;
    if (hy === 0) crop.y = bottom - crop.h;
  }
}

function dragCrop(at, e) {
  const [x, y] = [at.x, at.y];
  const reach = (e.pointerType === 'mouse' ? 12 : 26) / zoom;
  const near = handles()
    .map((k) => ({ k, d: Math.hypot(crop.x + crop.w * k[0] - x, crop.y + crop.h * k[1] - y) }))
    .sort((a, b) => a.d - b.d)[0];
  const was = { ...crop };
  if (near.d <= reach) {
    const [hx, hy] = near.k;
    return (to) => {
      const left = hx === 0 ? Math.max(0, Math.min(was.x + was.w - 2, to.x)) : was.x;
      const top = hy === 0 ? Math.max(0, Math.min(was.y + was.h - 2, to.y)) : was.y;
      const right = hx === 1 ? Math.min(art.width, Math.max(was.x + 2, to.x)) : was.x + was.w;
      const bottom = hy === 1 ? Math.min(art.height, Math.max(was.y + 2, to.y)) : was.y + was.h;
      crop = { x: left, y: top, w: right - left, h: bottom - top };
      holdRatio([hx, hy]);
    };
  }
  if (x > crop.x && y > crop.y && x < crop.x + crop.w && y < crop.y + crop.h) {
    return (to) => {
      crop.x = Math.max(0, Math.min(art.width - crop.w, was.x + to.x - x));
      crop.y = Math.max(0, Math.min(art.height - crop.h, was.y + to.y - y));
    };
  }
  return null;
}

export function applyCrop() {
  if (!crop) return;
  const [x, y] = [Math.round(crop.x), Math.round(crop.y)];
  const op = { t: 'crop', x, y, w: Math.max(1, Math.round(crop.x + crop.w) - x), h: Math.max(1, Math.round(crop.y + crop.h) - y) };
  setSelection(null);
  host.apply(op);
  startCrop();
}
export const cropToSelection = () => {
  if (!sel) return;
  const { x, y, w, h } = sel;
  host.apply({ t: 'crop', x, y, w, h });
  setSelection(null);
};

/* ---------- seleção ---------- */

export function setSelection(next) {
  sel = next;
  ants = sel && pixels.outlineOf(sel);
  host.selected(Boolean(sel));
  draw();
}
export const selectAll = () => setSelection(pixels.selectionFrom(new Uint8Array(art.width * art.height).fill(1), art.width, art.height));
export const invertSelection = () => setSelection(sel ? pixels.invert(sel, art.width, art.height) : null);
export const growSelection = (by) => sel && setSelection(pixels.growSelection(sel, by, art.width, art.height));
/** Seleciona o que está visível na arte. */
export function selectVisible() {
  const { data } = host.image();
  const mask = new Uint8Array(art.width * art.height);
  for (let p = 0; p < mask.length; p++) mask[p] = data[p * 4 + 3] > 127 ? 1 : 0;
  setSelection(pixels.selectionFrom(mask, art.width, art.height));
}

export function clearSelection() {
  if (!sel) return host.say('Selecione antes a área que quer apagar.');
  host.apply({ t: 'clear', sel });
}
export function fillSelection() {
  if (!sel) return host.say('Selecione antes a área que quer preencher.');
  host.apply({ t: 'fill', color: colors.front, opacity: 1, sel });
}

/* ---------- pincéis ---------- */

export const brushSize = () => (options.size[tool] ??= Math.max(6, Math.round(Math.max(art.width, art.height) * (tool === 'heal' ? 0.03 : 0.05))));
const round = (n) => Math.round(n * 10) / 10;

function strokeOp(at) {
  const base = { size: brushSize(), hard: options.hard[tool], opacity: options.opacity[tool], ...(sel && { sel }) };
  if (tool === 'brush') return { t: 'brush', ...base, color: colors.front };
  if (tool === 'eraser') return { t: 'eraser', ...base };
  if (tool === 'heal') return { t: 'heal', ...base };
  if (tool === 'focus') return { t: options.kind.focus, ...base, keep: options.keep, radius: Math.max(1.5, Math.min(24, base.size / (options.kind.focus === 'blur' ? 10 : 24))) };
  if (tool === 'tone') return { t: options.kind.tone, ...base, range: options.range };
  if (!source) {
    host.say('Antes, defina de onde copiar: toque em "Definir origem" ou use Alt e clique.');
    return null;
  }
  if (!offset || !options.aligned) offset = { dx: Math.round(source.x - at.x), dy: Math.round(source.y - at.y) };
  return { t: 'clone', ...base, ...offset };
}

function startStroke(at, pressure) {
  const op = strokeOp(at);
  if (!op) return;
  stroke = host.begin(op);
  stroke.op.pts = [];
  if (tool === 'heal') trail = [];
  extend(at, pressure);
}

function extend(at, pressure) {
  const point = [round(at.x), round(at.y), Math.round(pressure * 100) / 100];
  stroke.op.pts.push(...point);
  stroke.add(...point);
  trail?.push(point);
  host.touched(stroke.take());
  draw();
}

function endStroke() {
  const done = stroke;
  stroke = null;
  done.end();
  trail = null;
  host.touched(done.take());
  host.finish(done);
  draw();
}

function cancelStroke() {
  if (!stroke) return;
  host.cancel(stroke);
  stroke = trail = null;
  draw();
}

const pick = (at) => {
  const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
  if (x < 0 || y < 0 || x >= art.width || y >= art.height) return;
  const i = (y * art.width + x) * 4;
  const { data } = host.image();
  if (data[i + 3] < 8) return host.say('Aqui a arte está transparente.');
  setColor('front', `#${[0, 1, 2].map((k) => data[i + k].toString(16).padStart(2, '0')).join('')}`);
};

function wand(at, use) {
  const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
  if (x < 0 || y < 0 || x >= art.width || y >= art.height) return;
  use(pixels.wandMask(host.image(), x, y, options.tolerance, options.contiguous));
}

/* ---------- ponteiro ---------- */

const fingers = new Map();
let pinch = null;
let drag = null; // função que recebe cada novo ponto

const here = (e) => {
  const box = canvas.getBoundingClientRect();
  return { x: e.clientX - box.left, y: e.clientY - box.top };
};
const toArt = (p) => ({ x: (p.x - pan.x) / zoom, y: (p.y - pan.y) / zoom });
const pressureOf = (e) => (e.pointerType === 'pen' && e.pressure ? Math.max(PRESSURE_MIN, e.pressure) : 1);
const spread = () => {
  const [a, b] = [...fingers.values()];
  return { gap: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

canvas.addEventListener('pointerdown', (e) => {
  if (!art || e.button > 1) return;
  e.preventDefault();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(e.pointerId);
  const p = here(e);
  fingers.set(e.pointerId, p);
  mouse = e.pointerType === 'touch' ? null : p;
  if (fingers.size === 2) {
    // O segundo dedo vira zoom, e o que o primeiro começou é descartado.
    cancelStroke();
    draft = drag = null;
    pinch = { ...spread(), zoom };
    draw();
    return;
  }
  if (fingers.size > 2) return;
  const at = toArt(p);
  const now = e.button === 1 ? 'hand' : active();
  if (now === 'hand') {
    const from = { ...pan };
    drag = (to) => {
      pan = { x: from.x + to.x - p.x, y: from.y + to.y - p.y };
      changed();
    };
  } else if (now === 'zoom') setZoom(e.altKey ? zoom / 1.6 : zoom * 1.6, p.x, p.y);
  else if (now === 'pick' || (now === 'brush' && e.altKey)) pick(at);
  else if (now === 'clone' && (e.altKey || placing)) {
    source = at;
    offset = null;
    setPlacing(false);
    draw();
  } else if (now === 'bucket') {
    wand(at, (mask) => {
      const area = pixels.combine(sel, mask, sel ? 'and' : 'new', art.width, art.height);
      if (area) host.apply({ t: 'fill', color: colors.front, opacity: options.opacity.bucket, sel: area }, 'Balde');
    });
  } else if (now === 'crop') {
    const pull = crop && dragCrop(at, e);
    drag = pull && ((to) => (pull(toArt(to)), draw()));
  } else if (now === 'select') {
    const mode = e.shiftKey ? 'add' : e.altKey ? 'sub' : options.mode;
    if (options.kind.select === 'wand') wand(at, (mask) => setSelection(pixels.combine(sel, mask, mode, art.width, art.height)));
    else {
      draft = [[at.x, at.y]];
      drag = (to) => {
        const q = toArt(to);
        if (options.kind.select === 'lasso') draft.push([q.x, q.y]);
        else draft = [draft[0], [q.x, q.y]];
        draw();
      };
      drag.end = () => {
        const points = draft;
        draft = null;
        const moved = Math.max(...points.map((q) => Math.hypot(q[0] - at.x, q[1] - at.y))) * zoom;
        // Um clique solto tira a seleção, como nos editores de imagem.
        if (moved < 4) return mode === 'new' ? setSelection(null) : draw();
        setSelection(pixels.combine(sel, pixels.shapeMask(options.kind.select, points, art.width, art.height), mode, art.width, art.height));
      };
    }
  } else if (STROKES.includes(now)) startStroke(at, pressureOf(e));
});

canvas.addEventListener('pointermove', (e) => {
  if (!art) return;
  const p = here(e);
  if (e.pointerType !== 'touch') mouse = p;
  if (!fingers.has(e.pointerId)) return draw();
  fingers.set(e.pointerId, p);
  if (pinch) {
    if (fingers.size < 2) return;
    const now = spread();
    pan.x += now.x - pinch.x;
    pan.y += now.y - pinch.y;
    Object.assign(pinch, { x: now.x, y: now.y });
    return setZoom((pinch.zoom * now.gap) / pinch.gap, now.x, now.y);
  }
  if (stroke) {
    if (e.pointerType === 'touch') mouse = p;
    const steps = e.getCoalescedEvents?.() ?? [];
    for (const s of steps.length ? steps : [e]) extend(toArt(here(s)), pressureOf(s));
  } else drag?.(p);
});

function release(e, cancelled) {
  if (!fingers.delete(e.pointerId)) return;
  if (e.pointerType === 'touch') mouse = null;
  if (pinch) {
    if (!fingers.size) pinch = null;
    return;
  }
  if (stroke) {
    if (cancelled) cancelStroke();
    else endStroke();
  }
  const { end } = drag ?? {};
  drag = null;
  if (cancelled) draft = null;
  else end?.();
  draw();
}
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
canvas.addEventListener('pointerleave', () => {
  mouse = null;
  draw();
});
canvas.addEventListener(
  'wheel',
  (e) => {
    if (!art) return;
    e.preventDefault();
    const p = here(e);
    if (e.shiftKey) {
      pan.x -= e.deltaY || e.deltaX;
      changed();
    } else setZoom(zoom * Math.exp(-(e.deltaMode ? e.deltaY * 30 : e.deltaY) / 500), p.x, p.y);
  },
  { passive: false },
);
new ResizeObserver(() => art && changed()).observe(canvas);

/* ---------- barra de opções ---------- */

/** Tamanho em escala de potência: precisão nos pequenos, alcance nos grandes. */
const toSize = (v) => Math.max(1, Math.round((v / 100) ** 2.2 * 1000));
const fromSize = (s) => 100 * (s / 1000) ** (1 / 2.2);

export function syncOptions() {
  if (!art) return;
  if (STROKES.includes(tool)) {
    $('brushSize').value = fromSize(brushSize());
    if (document.activeElement !== $('brushPx')) $('brushPx').value = brushSize();
    $('brushHard').value = options.hard[tool] * 100;
  }
  if (tool in options.opacity) {
    $('brushForce').value = options.opacity[tool] * 100;
    $('forceText').textContent = tool === 'focus' || tool === 'tone' ? 'Força' : 'Opacidade';
  }
  for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', options.kind[b.closest('[data-for]').dataset.for] === b.dataset.kind);
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', options.mode === b.dataset.mode);
  $('rangeBox').hidden = !['dodge', 'burn'].includes(options.kind.tone);
  $('wandBox').hidden = !(tool === 'bucket' || (tool === 'select' && options.kind.select === 'wand'));
  $('tolerance').value = options.tolerance;
  $('contiguous').checked = options.contiguous;
  $('keepEdge').checked = options.keep;
  $('aligned').checked = options.aligned;
  $('toneRange').value = options.range;
  $('cropRatio').value = options.ratio;
  setPlacing(placing);
  $('frontColor').value = colors.front;
  $('backColor').value = colors.back;
}

function setPlacing(on) {
  placing = on;
  $('setSource').setAttribute('aria-pressed', on);
  if (on) host.say('Toque no ponto da arte que você quer copiar.');
  else host.say('');
}

export function setColor(which, value) {
  colors[which] = value;
  syncOptions();
}
export function swapColors() {
  [colors.front, colors.back] = [colors.back, colors.front];
  $('frontColor').value = colors.front;
  $('backColor').value = colors.back;
}
export function resetColors() {
  Object.assign(colors, { front: '#000000', back: '#ffffff' });
  syncOptions();
}
export function nudgeSize(k) {
  if (!art || !STROKES.includes(tool)) return;
  const now = brushSize();
  options.size[tool] = Math.max(1, Math.min(1000, k > 1 ? Math.max(now + 1, Math.round(now * k)) : Math.min(now - 1, Math.round(now * k))));
  syncOptions();
  draw();
}
export function setKind(group, kind) {
  options.kind[group] = kind;
  syncOptions();
  draw();
}
export const kindOf = (group) => options.kind[group];

export function setTool(name) {
  cancelStroke();
  draft = null;
  tool = name;
  placing = false;
  if (!art) return;
  crop = null;
  if (name === 'crop') {
    if (phone()) fit(); // para as alças ficarem todas à vista
    startCrop();
  }
  canvas.dataset.tool = active();
  syncOptions();
  draw();
}

/* ---------- abrir e fechar ---------- */

export function open(given) {
  const same = art && art.id === given.id;
  art = given;
  if (same) return draw();
  Object.assign(options.size, { heal: null, brush: null, clone: null, eraser: null, focus: null, tone: null });
  source = offset = null;
  setSelection(null);
  fit();
}

export function close() {
  cancelStroke();
  art = crop = draft = source = offset = sel = ants = null;
  host.selected(false);
}
/** Interrompe o traço antes de o histórico andar. */
export const interrupt = cancelStroke;

export function init(given) {
  host = given;
  for (const b of document.querySelectorAll('[data-kind]')) b.addEventListener('click', () => setKind(b.closest('[data-for]').dataset.for, b.dataset.kind));
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      options.mode = b.dataset.mode;
      syncOptions();
    });
  }
  const live = (id, use) => $(id).addEventListener('input', () => (use($(id)), draw()));
  live('brushSize', (el) => (($('brushPx').value = options.size[tool] = toSize(el.value))));
  live('brushPx', (el) => {
    const v = Math.round(Number(el.value.replace(',', '.')));
    if (v >= 1 && v <= 1000) $('brushSize').value = fromSize((options.size[tool] = v));
  });
  $('brushPx').addEventListener('blur', syncOptions);
  live('brushHard', (el) => (options.hard[tool] = el.value / 100));
  live('brushForce', (el) => (options.opacity[tool] = el.value / 100));
  live('tolerance', (el) => (options.tolerance = Number(el.value)));
  live('contiguous', (el) => (options.contiguous = el.checked));
  live('keepEdge', (el) => (options.keep = el.checked));
  live('aligned', (el) => ((options.aligned = el.checked), (offset = null)));
  live('toneRange', (el) => (options.range = el.value));
  live('frontColor', (el) => (colors.front = el.value));
  live('backColor', (el) => (colors.back = el.value));
  $('cropRatio').addEventListener('change', () => {
    options.ratio = $('cropRatio').value;
    if (crop) startCrop();
  });
  $('setSource').addEventListener('click', () => setPlacing(!placing));
  $('swapColors').addEventListener('click', swapColors);
  $('cropGo').addEventListener('click', applyCrop);
  $('selClear').addEventListener('click', clearSelection);
  $('selFill').addEventListener('click', fillSelection);
  $('selInvert').addEventListener('click', invertSelection);
  $('selNone').addEventListener('click', () => setSelection(null));
  $('selCrop').addEventListener('click', cropToSelection);
  canvas.addEventListener('keydown', (e) => {
    if (!art) return;
    if (e.key === 'Enter' && crop) applyCrop();
    else if (e.key === 'Escape') {
      cancelStroke();
      if (placing) setPlacing(false);
      else if (crop) startCrop();
      else if (sel) setSelection(null);
    } else return;
    e.preventDefault();
  });
}
