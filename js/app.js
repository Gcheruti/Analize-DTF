import * as core from './core.js';
import { samples } from './samples.js';
import { loadProject, saveProject } from './store.js';

const $ = (id) => document.getElementById(id);
const MAX_PIXELS = 16_000_000; // limite de canvas em celulares
const EMPTY_LENGTH = 30;
const uid = () => Math.random().toString(36).slice(2, 10);
const num = (text) => Number(String(text).trim().replace(',', '.'));
const fmt = (n, digits = 1) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits, useGrouping: false });

// `state` é JSON puro, o que torna desfazer e salvar simples.
// Os pixels ficam em `assets`, por id de arte.
let state = { sheetW: 57, gap: 0.5, rotate: true, auto: true, samples: false, arts: [], pieces: [] };
const assets = new Map();
let selected = null; // id da peça
let zoom = 1;
let undo = [];
let redo = [];
let busy = false;

const artOf = (piece) => state.arts.find((a) => a.id === piece.art);
const current = () => state.pieces.find((p) => p.id === selected);
const boxOf = (p) => ({ x: p.x, y: p.y, ...core.footprint(artOf(p), p.rot) });
const sheetLength = () =>
  state.pieces.length ? Math.max(...state.pieces.map((p) => p.y + boxOf(p).h)) + state.gap : 0;

function notice(text = '') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

/* ---------- imagens ---------- */

function toCanvas(source, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, w, h);
  return c;
}

const settingsKey = (a) => JSON.stringify([a.bg, a.tol, a.holes, a.solid]);

/** Recalcula a arte a partir do original, conforme os ajustes dela. */
function process(art) {
  const asset = assets.get(art.id);
  const key = settingsKey(art);
  if (asset.key === key) return;
  const { width, height } = asset.original;
  const img = asset.original.getContext('2d').getImageData(0, 0, width, height);
  if (art.bg) core.removeFlatBackground(img, { tolerance: art.tol, holes: art.holes });
  if (art.solid) core.hardenEdges(img);
  const { box, semi } = core.inspectAlpha(img);
  const crop = box ?? { x: 0, y: 0, w: width, h: height };
  const work = document.createElement('canvas');
  work.width = crop.w;
  work.height = crop.h;
  work.getContext('2d').putImageData(img, -crop.x, -crop.y);
  const s = Math.min(1, 900 / Math.max(crop.w, crop.h));
  const thumb = toCanvas(work, Math.max(1, Math.round(crop.w * s)), Math.max(1, Math.round(crop.h * s)));
  Object.assign(asset, { key, work, semi, blank: !box, url: thumb.toDataURL('image/png') });
}

/** Muda ajustes da arte sem mudar a escala do desenho quando o recorte muda. */
function retouch(art, change) {
  const before = assets.get(art.id).work.width;
  Object.assign(art, change);
  process(art);
  const { work } = assets.get(art.id);
  art.w = (art.w * work.width) / before;
  art.ratio = work.height / work.width;
}

function addArt(original, { name, w, qty = 1, bg = false, blob }) {
  const art = { id: uid(), name, w: 1, ratio: 1, bg, tol: 28, holes: false, solid: false };
  const border = core.borderColor(original.getContext('2d').getImageData(0, 0, original.width, original.height));
  assets.set(art.id, { original, blob, flat: Boolean(border && border.share > 0.85) });
  process(art);
  const { work } = assets.get(art.id);
  art.ratio = work.height / work.width;
  // Sem medida definida, usa 300 DPI, limitado à largura do filme.
  art.w = w ?? Math.min((work.width * 2.54) / core.DPI, state.sheetW - 2 * state.gap);
  state.arts.push(art);
  setCopies(art, qty);
  return art;
}

function setCopies(art, qty) {
  const mine = state.pieces.filter((p) => p.art === art.id);
  if (qty < mine.length) {
    const drop = new Set(mine.slice(qty).map((p) => p.id));
    state.pieces = state.pieces.filter((p) => !drop.has(p.id));
    if (drop.has(selected)) selected = mine[0]?.id ?? null;
  }
  for (let i = mine.length; i < qty; i++) {
    const y = sheetLength() || state.gap;
    state.pieces.push({ id: uid(), art: art.id, x: state.gap, y, rot: 0 });
  }
}

async function addFiles(files) {
  const list = [...files];
  if (!list.length || busy) return;
  busy = true;
  notice('Preparando as artes…');
  const ready = [];
  const problems = [];
  for (const file of list) {
    try {
      const bmp = await createImageBitmap(file);
      const s = Math.min(1, Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
      if (s < 1) problems.push(`${file.name} é muito grande e foi reduzida.`);
      ready.push({
        canvas: toCanvas(bmp, Math.floor(bmp.width * s), Math.floor(bmp.height * s)),
        name: file.name.replace(/\.[^.]+$/, ''),
        blob: s === 1 ? file : undefined,
      });
      bmp.close();
    } catch {
      problems.push(`Não consegui abrir ${file.name}. Use PNG, JPG ou WebP.`);
    }
  }
  busy = false;
  if (ready.length) {
    commit(() => {
      if (state.samples) Object.assign(state, { samples: false, arts: [], pieces: [], auto: true });
      let last;
      for (const { canvas, name, blob } of ready) last = addArt(canvas, { name, blob });
      selected = state.pieces.find((p) => p.art === last.id).id;
    });
  }
  notice(problems.join(' '));
}

/* ---------- histórico e gravação ---------- */

function commit(change) {
  undo.push(JSON.stringify(state));
  if (undo.length > 60) undo.shift();
  redo = [];
  change();
  refresh();
}

function travel(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(state));
  state = JSON.parse(from.pop());
  state.arts.forEach(process);
  refresh();
}

let saveTimer;
let saving = Promise.resolve();

/** Grava uma cópia do momento, uma gravação por vez, para nunca misturar versões. */
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const copy = JSON.parse(JSON.stringify(state));
  saving = saving.then(async () => {
    const arts = [];
    for (const { id } of copy.arts) {
      const asset = assets.get(id);
      asset.blob ??= await new Promise((ok) => asset.original.toBlob(ok));
      arts.push({ id, blob: asset.blob, flat: asset.flat });
    }
    await saveProject({ state: copy, arts });
  });
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

// No celular, o navegador pode fechar a página assim que ela sai da tela.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && saveTimer) saveNow();
});

/* ---------- desenho da tela ---------- */

function arrange() {
  if (!state.auto) return;
  const items = state.pieces.map((p) => ({ id: p.id, ...core.footprint(artOf(p), 0) }));
  const { placed, tooBig } = core.pack(items, state.sheetW, state.gap, state.rotate);
  for (const p of state.pieces) Object.assign(p, placed.get(p.id));
  let y = Math.max(0, ...state.pieces.filter((p) => placed.has(p.id)).map((p) => p.y + boxOf(p).h));
  for (const id of tooBig) {
    const p = state.pieces.find((q) => q.id === id);
    Object.assign(p, { x: state.gap, y: y + state.gap, rot: 0 });
    y = p.y + boxOf(p).h;
  }
}

function findProblems() {
  const boxes = state.pieces.map(boxOf);
  const clash = new Set();
  let outside = false;
  boxes.forEach((a, i) => {
    if (a.x < -0.01 || a.y < -0.01 || a.x + a.w > state.sheetW + 0.01) {
      clash.add(state.pieces[i].id);
      outside = true;
    }
    for (let j = i + 1; j < boxes.length; j++) {
      if (core.overlaps(a, boxes[j])) clash.add(state.pieces[i].id).add(state.pieces[j].id);
    }
  });
  return { clash, outside };
}

function refresh() {
  arrange();
  if (!current()) selected = null;
  draw();
  saveSoon();
}

function setIfIdle(id, value) {
  if (document.activeElement !== $(id)) $(id).value = value;
}

function draw() {
  drawSheet();
  drawArts();
  drawArtPanel();
  setIfIdle('sheetW', fmt(state.sheetW));
  setIfIdle('gap', fmt(state.gap, 2));
  $('rotate').checked = state.rotate;
  $('sampleNote').hidden = !state.samples;
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
  $('save').disabled = busy || !state.pieces.length;
  $('pack').disabled = !state.pieces.length;
}

function drawSheet() {
  const { clash, outside } = findProblems();
  const length = sheetLength();
  const H = length || EMPTY_LENGTH;
  const W = state.sheetW;
  const sheet = $('sheet');
  const hadFocus = sheet.contains(document.activeElement);
  sheet.style.aspectRatio = `${W} / ${H}`;
  sheet.replaceChildren(
    ...state.pieces.map((p) => {
      const art = artOf(p);
      const box = boxOf(p);
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `piece${p.id === selected ? ' on' : ''}${clash.has(p.id) ? ' clash' : ''}`;
      el.dataset.id = p.id;
      el.setAttribute('aria-label', `${art.name}, ${fmt(box.w)} por ${fmt(box.h)} cm`);
      el.setAttribute('aria-pressed', p.id === selected);
      Object.assign(el.style, {
        left: `${(box.x / W) * 100}%`,
        top: `${(box.y / H) * 100}%`,
        width: `${(box.w / W) * 100}%`,
        height: `${(box.h / H) * 100}%`,
      });
      const img = document.createElement('img');
      img.src = assets.get(art.id).url;
      img.alt = '';
      img.draggable = false;
      Object.assign(img.style, {
        width: `${(art.w / box.w) * 100}%`,
        height: `${((art.w * art.ratio) / box.h) * 100}%`,
        transform: `translate(-50%, -50%) rotate(${p.rot}deg)`,
      });
      el.append(img);
      return el;
    }),
  );
  if (!state.pieces.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Envie suas artes para montar a folha.';
    sheet.append(p);
  }
  if (hadFocus && selected) sheet.querySelector('.on')?.focus({ preventScroll: true });

  $('size').textContent = `${fmt(W)} × ${fmt(length)} cm`;
  const area = state.pieces.reduce((sum, p) => sum + boxOf(p).w * boxOf(p).h, 0);
  $('usage').textContent = outside
    ? 'Há arte fora do filme'
    : clash.size
      ? 'Há artes sobrepostas'
      : length
        ? `${Math.round((area / (W * length)) * 100)}% do filme ocupado`
        : 'Folha vazia';
}

function drawArts() {
  $('arts').replaceChildren(
    ...state.arts.map((art) => {
      const qty = state.pieces.filter((p) => p.art === art.id).length;
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.art = art.id;
      b.setAttribute('aria-pressed', current()?.art === art.id);
      const img = document.createElement('img');
      img.src = assets.get(art.id).url;
      img.alt = '';
      const text = document.createElement('span');
      const name = document.createElement('b');
      name.textContent = art.name;
      const size = document.createElement('small');
      size.textContent = `${fmt(art.w)} × ${fmt(art.w * art.ratio)} cm`;
      text.append(name, size);
      const count = document.createElement('span');
      count.textContent = `${qty}×`;
      b.append(img, text, count);
      li.append(b);
      return li;
    }),
  );
}

function drawArtPanel() {
  const piece = current();
  $('artPanel').hidden = !piece;
  if (!piece) return;
  const art = artOf(piece);
  const asset = assets.get(art.id);
  $('artName').textContent = art.name;
  setIfIdle('artW', fmt(art.w));
  setIfIdle('artH', fmt(art.w * art.ratio));
  setIfIdle('artQty', state.pieces.filter((p) => p.art === art.id).length);
  $('bgOn').checked = art.bg;
  $('bgMore').hidden = !art.bg;
  $('bgTol').value = art.tol;
  $('bgHoles').checked = art.holes;
  $('solid').checked = art.solid;

  const dpi = core.effectiveDpi(asset.work.width, art.w);
  const say = [];
  if (asset.blank) say.push('Nada sobrou desta arte. Diminua a tolerância.');
  else {
    say.push(
      dpi >= 250
        ? `${dpi} DPI neste tamanho, bom para imprimir.`
        : dpi >= 150
          ? `${dpi} DPI neste tamanho, pode perder nitidez.`
          : `${dpi} DPI neste tamanho, vai sair borrada. Reduza ou envie um arquivo maior.`,
    );
    if (asset.flat && !art.bg) say.push('Parece ter fundo liso, que seria impresso junto.');
    if (asset.semi > 0.05 && !art.solid) {
      say.push(`${Math.round(asset.semi * 100)}% da arte é semitransparente e pode sair com branco aparente.`);
    }
  }
  $('quality').textContent = say.join(' ');
  $('quality').classList.toggle('low', asset.blank || dpi < 150);
}

/* ---------- arrastar e teclado ---------- */

function moveTo(piece, x, y) {
  const box = boxOf(piece);
  piece.x = Math.max(0, Math.min(x, Math.max(0, state.sheetW - box.w)));
  piece.y = Math.max(0, y);
}

$('sheet').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.piece');
  if (!el || e.button) return;
  // No toque, o primeiro toque seleciona, para a folha continuar rolando com o dedo.
  if (e.pointerType !== 'mouse' && el.dataset.id !== selected) return;
  const piece = state.pieces.find((p) => p.id === el.dataset.id);
  const rect = $('sheet').getBoundingClientRect();
  const cm = state.sheetW / rect.width;
  const start = { x: e.clientX, y: e.clientY, px: piece.x, py: piece.y, before: JSON.stringify(state) };
  let moved = false;
  el.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = ev.clientX - start.x;
    const dy = ev.clientY - start.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    moveTo(piece, start.px + dx * cm, start.py + dy * cm);
    el.style.left = `${(piece.x * 100) / state.sheetW}%`;
    el.style.top = `${piece.y / cm}px`;
  };
  const end = () => {
    el.removeEventListener('pointermove', move);
    if (!moved) return;
    undo.push(start.before);
    redo = [];
    state.auto = false;
    selected = piece.id;
    refresh();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', end, { once: true });
});

$('sheet').addEventListener('click', (e) => {
  const id = e.target.closest('.piece')?.dataset.id ?? null;
  if (id === selected) return;
  selected = id;
  draw();
});

$('sheet').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!current()) return;
  if (step) {
    e.preventDefault();
    const by = e.shiftKey ? 1 : 0.1;
    commit(() => {
      state.auto = false;
      moveTo(current(), current().x + step[0] * by, current().y + step[1] * by);
    });
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    removeSelected();
  }
});

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.matches('input:not([type=checkbox], [type=range])')) return;
  e.preventDefault();
  if (e.shiftKey) travel(redo, undo);
  else travel(undo, redo);
});

/* ---------- controles ---------- */

function removeSelected() {
  commit(() => {
    const { art } = current();
    state.pieces = state.pieces.filter((p) => p.id !== selected);
    selected = null;
    if (!state.pieces.some((p) => p.art === art)) state.arts = state.arts.filter((a) => a.id !== art);
  });
}

/** Liga um campo de número: aplica ao sair dele ou no Enter, e rejeita valor inválido. */
function numberField(id, min, max, apply, integer = false) {
  const el = $(id);
  let typed = false;
  el.addEventListener('input', () => (typed = true));
  el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
  el.addEventListener('blur', () => {
    if (!typed) return;
    typed = false;
    const v = num(el.value);
    if (el.value.trim() && v >= min && v <= max && (!integer || Number.isInteger(v))) {
      notice();
      commit(() => apply(v));
    } else {
      notice(`Use um ${integer ? 'número inteiro' : 'valor'} de ${fmt(min, 2)} a ${fmt(max, 2)}.`);
      draw();
    }
  });
}

// Guarda a arte ao focar: ao tocar em outra peça, o campo perde o foco depois da seleção.
let editing = null;
for (const id of ['artW', 'artH', 'artQty']) $(id).addEventListener('focus', () => (editing = current()?.art));
const edited = () => state.arts.find((a) => a.id === editing);
numberField('artW', 0.5, 200, (v) => edited() && (edited().w = v));
numberField('artH', 0.5, 500, (v) => edited() && (edited().w = v / edited().ratio));
numberField('artQty', 1, 300, (v) => edited() && setCopies(edited(), v), true);
numberField('sheetW', 10, 200, (v) => (state.sheetW = v));
numberField('gap', 0, 5, (v) => (state.gap = v));

const tweak = (id, read) =>
  $(id).addEventListener('change', () => commit(() => retouch(artOf(current()), read($(id)))));
tweak('bgOn', (el) => ({ bg: el.checked }));
tweak('bgTol', (el) => ({ tol: Number(el.value) }));
tweak('bgHoles', (el) => ({ holes: el.checked }));
tweak('solid', (el) => ({ solid: el.checked }));

$('rotate').addEventListener('change', () => commit(() => (state.rotate = $('rotate').checked)));
$('pack').addEventListener('click', () => commit(() => (state.auto = true)));
$('undo').addEventListener('click', () => travel(undo, redo));
$('redo').addEventListener('click', () => travel(redo, undo));
$('del').addEventListener('click', removeSelected);
$('dup').addEventListener('click', () =>
  commit(() => {
    const art = artOf(current());
    setCopies(art, state.pieces.filter((p) => p.art === art.id).length + 1);
  }),
);
$('turn').addEventListener('click', () =>
  commit(() => {
    state.auto = false;
    const p = current();
    p.rot = (p.rot + 90) % 360;
    moveTo(p, p.x, p.y);
  }),
);
$('clear').addEventListener('click', () =>
  commit(() => Object.assign(state, { arts: [], pieces: [], samples: false, auto: true })),
);
$('arts').addEventListener('click', (e) => {
  const id = e.target.closest('button')?.dataset.art;
  if (!id) return;
  selected = state.pieces.find((p) => p.art === id).id;
  draw();
});
$('shirt').addEventListener('change', () => {
  const v = $('shirt').value;
  $('sheet').classList.toggle('none', v === 'none');
  $('sheet').style.background = v === 'none' ? '' : v;
});
const setZoom = (z) => {
  zoom = Math.max(0.5, Math.min(4, z));
  $('film').style.setProperty('--zoom', zoom);
};
$('zoomIn').addEventListener('click', () => setZoom(zoom * 1.35));
$('zoomOut').addEventListener('click', () => setZoom(zoom / 1.35));

$('add').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  await addFiles($('file').files);
  $('file').value = '';
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  addFiles(e.dataTransfer.files);
});

/* ---------- exportação ---------- */

function renderPng(onProgress) {
  const width = core.cmToPx(state.sheetW);
  const height = core.cmToPx(sheetLength());
  const ppcm = core.DPI / 2.54;
  const bandHeight = 256;
  const band = document.createElement('canvas');
  band.width = width;
  band.height = bandHeight;
  const g = band.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const jobs = state.pieces.map((p) => {
    const art = artOf(p);
    const box = boxOf(p);
    return { box, rot: (p.rot * Math.PI) / 180, w: art.w * ppcm, h: art.w * art.ratio * ppcm, img: assets.get(art.id).work };
  });
  return core.encodePng({
    width,
    height,
    bandHeight,
    onProgress,
    drawBand: async (y, h) => {
      await new Promise((ok) => setTimeout(ok)); // deixa a tela respirar
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, width, bandHeight);
      for (const { box, rot, w, h: ih, img } of jobs) {
        if ((box.y + box.h) * ppcm < y || box.y * ppcm > y + h) continue;
        g.setTransform(1, 0, 0, 1, (box.x + box.w / 2) * ppcm, (box.y + box.h / 2) * ppcm - y);
        g.rotate(rot);
        g.drawImage(img, -w / 2, -ih / 2, w, ih);
      }
      return g.getImageData(0, 0, width, h).data;
    },
  });
}

async function deliver(blob, filename) {
  // Na prévia do Claude, o download passa pela própria plataforma.
  if (window.claude?.use) {
    const downloads = await window.claude.use('downloads');
    if (!downloads) throw new Error('Esta prévia não permite baixar arquivos.');
    await downloads.save({ filename, data: blob });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

$('save').addEventListener('click', async () => {
  if (findProblems().outside) {
    notice('Há arte fora do filme. Diminua a arte marcada em vermelho ou aumente a largura do filme.');
    $('notice').scrollIntoView({ block: 'center' });
    return;
  }
  busy = true;
  const label = $('save').textContent;
  $('save').disabled = true;
  document.querySelector('main').inert = true;
  document.querySelector('header').inert = true;
  notice();
  try {
    const blob = await renderPng((f) => ($('save').textContent = `Gerando ${Math.round(f * 100)}%`));
    const name = `folha-dtf-${fmt(state.sheetW)}x${fmt(sheetLength())}cm-300dpi.png`;
    await deliver(blob, name);
    notice(`${name} gerado, com ${fmt(blob.size / 1048576)} MB.`);
  } catch (err) {
    notice(err?.code === 'declined' ? 'Download cancelado.' : `Não consegui gerar o arquivo. ${err?.message ?? ''}`);
  } finally {
    busy = false;
    $('save').textContent = label;
    document.querySelector('main').inert = false;
    document.querySelector('header').inert = false;
    draw();
  }
});

/* ---------- início ---------- */

async function start() {
  $('sheet').classList.add('none');
  const saved = await loadProject();
  if (saved) {
    try {
      for (const { id, blob, flat } of saved.arts) {
        const bmp = await createImageBitmap(blob);
        assets.set(id, { original: toCanvas(bmp, bmp.width, bmp.height), blob, flat });
      }
      state = saved.state;
      state.arts.forEach(process);
      refresh();
      return;
    } catch {
      assets.clear();
    }
  }
  await Promise.race([document.fonts.load('800 40px Archivo').catch(() => {}), new Promise((ok) => setTimeout(ok, 1500))]);
  for (const s of samples()) addArt(s.canvas, s);
  state.samples = true;
  selected = state.pieces[0].id;
  refresh();
}
start();
