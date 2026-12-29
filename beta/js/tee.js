// Visualizador: a arte sobre uma camiseta, na cor e no tamanho escolhidos.
// As imagens em img/ são de um modelo 3D próprio. A luz dá as dobras, as áreas dizem
// onde há tecido e gola, e o mapa de dobras diz quanto cada ponto do tecido se deslocou.

const $ = (id) => document.getElementById(id);
const canvas = $('teeCanvas');
const g = canvas.getContext('2d', { willReadFrequently: true });

const SPAN = 90; // cm que a imagem cobre
const MIDDLE = 34.5; // altura do centro da imagem, em cm acima da barra
const CHEST = 53.6; // largura da camiseta modelada, em cm
const TOP = 55.5; // onde a arte começa, um pouco abaixo da gola
// Largura no peito, em cm. São médias; quem mede a própria camiseta digita o valor.
const CHESTS = { 2: 30, 4: 32, 6: 35, 8: 38, 10: 40, 12: 43, 14: 46, P: 50, M: 53, G: 56, GG: 60, XG: 65 };

let photos = null; // as três imagens, inteiras
let parts = null; // { size, light, area, bend, key } o trecho visível, em pixels da tela
let view = { z: 1, x: 0, y: 0 }; // zoom e canto do trecho, de 0 a 1
let api = null; // funções do editor
let shirt = null; // camiseta já pintada, sem a arte
let shirtKey = '';
let ink = null; // { data, w, h, key } arte reduzida
let live = null; // posição durante o arraste
let queued = false;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

async function open(name) {
  const img = new Image();
  img.src = new URL(`../img/${name}`, import.meta.url);
  await img.decode();
  return img;
}

async function load() {
  photos ??= await Promise.all(['camiseta-luz.jpg', 'camiseta-areas.png', 'camiseta-dobras.png'].map(open));
}

const scratch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
/** Recorta das imagens o trecho que o zoom mostra. */
function crop(size) {
  const key = `${size}|${view.z}|${view.x}|${view.y}`;
  if (parts?.key === key) return;
  scratch.canvas.width = scratch.canvas.height = size;
  scratch.imageSmoothingQuality = 'high';
  const [light, area, bend] = photos.map((img) => {
    const n = img.naturalWidth;
    scratch.drawImage(img, view.x * n, view.y * n, n / view.z, n / view.z, 0, 0, size, size);
    return scratch.getImageData(0, 0, size, size).data;
  });
  parts = { size, light, area, bend, key };
}

/** Celular usa menos pixels, que já enchem a tela dele. */
const screenSize = () => (canvas.clientWidth * (window.devicePixelRatio || 1) > 1000 ? 1500 : 1000);

const lum = ([r, gg, b]) => (0.299 * r + 0.587 * gg + 0.114 * b) / 255;

/** Pinta o tecido. O preto recebe um pouco de brilho, senão as dobras sumiriam. */
function paintShirt(color) {
  const { size, light, area } = parts;
  const base = rgb(color);
  const l = lum(base);
  const sheen = 60 * (1 - l);
  const wall = l > 0.75 ? [150, 152, 156] : [226, 225, 222];
  const out = new ImageData(size, size);
  const cloth = new Float32Array(256);
  for (let v = 0; v < 256; v++) cloth[v] = (v / 194) ** 1.5;
  for (let i = 0; i < out.data.length; i += 4) {
    const k = cloth[light[i]];
    const m = area[i] / 255;
    const floor = light[i] / 200;
    for (let c = 0; c < 3; c++) out.data[i + c] = (base[c] * 0.9 * k + sheen * (k - 0.72)) * m + wall[c] * floor * (1 - m);
    out.data[i + 3] = 255;
  }
  return out;
}

const chestOf = ({ size, chest }) => CHESTS[size] ?? chest ?? CHESTS.M;
const scaleOf = () => chestOf(api.look()) / CHEST;

/** Suaviza na horizontal ou na vertical, sem escurecer as bordas transparentes. */
function soften(data, w, h, step) {
  const out = new Uint8ClampedArray(data.length);
  const n = step === 1 ? w : h;
  const lines = step === 1 ? h : w;
  const by = step === 1 ? 1 : w;
  const next = step === 1 ? w : 1;
  for (let l = 0; l < lines; l++) {
    for (let k = 0; k < n; k++) {
      let r = 0;
      let gg = 0;
      let b = 0;
      let a = 0;
      for (let q = -2; q <= 2; q++) {
        const kk = k + q;
        if (kk < 0 || kk >= n) continue;
        const j = (l * next + kk * by) * 4;
        const t = SOFT[q + 2] * data[j + 3];
        r += data[j] * t;
        gg += data[j + 1] * t;
        b += data[j + 2] * t;
        a += t;
      }
      const o = (l * next + k * by) * 4;
      if (a) {
        out[o] = r / a;
        out[o + 1] = gg / a;
        out[o + 2] = b / a;
        out[o + 3] = a;
      }
    }
  }
  return out;
}
const SOFT = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];

/** Reduz a arte para perto do tamanho na tela. Pontos de retícula se misturam, como a olho. */
function shrink(work, key, w, dotted) {
  if (dotted) w = Math.min(1800, w * 2);
  key += dotted;
  if (ink?.key === key && ink.w === w) return;
  const h = Math.max(1, Math.round((w * work.height) / work.width));
  let from = work;
  // Reduz pela metade de cada vez, para nenhum ponto ser pulado.
  while (from.width > w * 2) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(from.width / 2);
    c.height = Math.max(1, Math.ceil(from.height / 2));
    c.getContext('2d').drawImage(from, 0, 0, c.width, c.height);
    from = c;
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const k = c.getContext('2d', { willReadFrequently: true });
  k.imageSmoothingQuality = 'high';
  k.drawImage(from, 0, 0, w, h);
  let { data } = k.getImageData(0, 0, w, h);
  if (dotted) data = soften(soften(data, w, h, 1), w, h, 2);
  ink = { key, w, h, data };
}

function draw(forced) {
  queued = false;
  if (!photos || !$('tee').open) return;
  crop(forced > 0 && forced < 5000 ? forced : screenSize());
  const { size, light, area, bend } = parts;
  const { color } = api.look();
  if (shirtKey !== color + parts.key) {
    shirt = paintShirt(color);
    shirtKey = color + parts.key;
  }
  if (canvas.width !== size) canvas.width = canvas.height = size;
  g.putImageData(shirt, 0, 0);

  const art = api.art();
  if (!art) return;
  const at = live ?? art.tee ?? { x: 0, y: 0 };
  const scale = scaleOf();
  const w = live?.w ?? art.w;
  const h = w * art.ratio;
  const pxcm = (size * view.z) / SPAN / scale; // pixels por cm de verdade
  // De longe os pontos do halftone se misturam; de perto, aparecem.
  const mixed = Boolean(art.ht) && (pxcm * 2.54) / art.lpi < 4;
  shrink(api.work(art), api.key(art), Math.max(8, Math.min(2600, Math.round(w * pxcm))), mixed);
  const ox = size * view.z * (0.5 - view.x); // onde fica o centro da camiseta na tela
  const oy = size * view.z * (0.5 - view.y);

  const left = at.x - w / 2;
  const top = TOP * scale - at.y;
  const clampPx = (v) => Math.max(0, Math.min(size, v));
  const x0 = clampPx(Math.floor(ox + (left - 1.5) * pxcm));
  const x1 = clampPx(Math.ceil(ox + (left + w + 1.5) * pxcm));
  const y0 = clampPx(Math.floor(oy + (MIDDLE * scale - top - 1.5) * pxcm));
  const y1 = clampPx(Math.ceil(oy + (MIDDLE * scale - top + h + 1.5) * pxcm));
  if (x1 <= x0 || y1 <= y0) return;
  const patch = g.getImageData(x0, y0, x1 - x0, y1 - y0);
  const out = patch.data;
  const src = ink.data;
  for (let y = y0, o = 0; y < y1; y++) {
    for (let x = x0; x < x1; x++, o += 4) {
      const i = (y * size + x) * 4;
      const cover = (area[i + 2] / 255) * (1 - area[i + 1] / 255);
      if (!cover) continue;
      const cx = ((x + 0.5) / size / view.z + view.x - 0.5) * SPAN + (bend[i] - 128) / 127;
      const cy = MIDDLE + (0.5 - view.y - (y + 0.5) / size / view.z) * SPAN + (bend[i + 1] - 128) / 127;
      const u = ((cx * scale - left) / w) * ink.w - 0.5;
      const v = ((top - cy * scale) / h) * ink.h - 0.5;
      if (u < -0.5 || v < -0.5 || u > ink.w - 0.5 || v > ink.h - 0.5) continue;
      const ux = Math.max(0, Math.min(ink.w - 2, Math.floor(u)));
      const vy = Math.max(0, Math.min(ink.h - 2, Math.floor(v)));
      const fx = Math.max(0, Math.min(1, u - ux));
      const fy = Math.max(0, Math.min(1, v - vy));
      let r = 0;
      let gg = 0;
      let b = 0;
      let a = 0;
      for (let q = 0; q < 4; q++) {
        const j = ((vy + (q >> 1)) * ink.w + ux + (q & 1)) * 4;
        const k = (q & 1 ? fx : 1 - fx) * (q >> 1 ? fy : 1 - fy) * src[j + 3];
        r += src[j] * k;
        gg += src[j + 1] * k;
        b += src[j + 2] * k;
        a += k;
      }
      if (!a) continue;
      // A tinta acompanha a luz do tecido e tem um leve brilho próprio.
      const k = (light[i] / 190) ** 1.25;
      const shine = 7 * (k - 0.9);
      const t = (a / 255) * cover;
      out[o] += ((r / a) * k + shine - out[o]) * t;
      out[o + 1] += ((gg / a) * k + shine - out[o + 1]) * t;
      out[o + 2] += ((b / a) * k + shine - out[o + 2]) * t;
    }
  }
  g.putImageData(patch, x0, y0);
}

const redraw = () => {
  if (!queued) requestAnimationFrame(() => draw());
  queued = true;
};

const decimal = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1, useGrouping: false });

function sync() {
  const art = api.art();
  if (!art) return;
  const { color, size } = api.look();
  const chest = chestOf(api.look());
  $('teeTitle').textContent = art.name;
  $('teeColor').value = color;
  $('teeSize').value = CHESTS[size] ? size : 'custom';
  if (document.activeElement !== $('teeChest')) $('teeChest').value = decimal(chest);
  const swatches = [...document.querySelectorAll('[data-tee]')];
  for (const b of swatches) b.setAttribute('aria-pressed', b.dataset.tee === color);
  $('teeW').value = art.w;
  if (document.activeElement !== $('teeWNum')) $('teeWNum').value = decimal(art.w);
  $('teeRecipe').value = art.recipe ?? 'auto';
  const other = api.canMatch(art, color);
  $('teeMatch').hidden = !other;
  if (!photos) return;
  const { x, y } = art.tee ?? { x: 0, y: 0 };
  const h = art.w * art.ratio;
  const over = Math.abs(x) + art.w / 2 > chest / 2 || h + y > TOP * scaleOf();
  $('teeNote').textContent = over
    ? `A arte (${decimal(art.w)} × ${decimal(h)} cm) passa da camiseta. Diminua a largura ou mude de lugar.`
    : other
      ? 'Esta arte foi preparada para outra cor de camiseta. Toque em "Vazar esta cor na arte" para ajustar.'
      : `Arte com ${decimal(art.w)} × ${decimal(h)} cm. Arraste para mudar de lugar.`;
}

/** Chamado pelo editor quando algo muda. */
export function refreshTee() {
  if (!$('tee').open) return;
  if (!api.art()) return $('tee').close();
  sync();
  redraw();
}

export async function openTee(editor) {
  api = editor;
  $('teeNote').textContent = 'Abrindo a camiseta…';
  $('tee').showModal();
  look(1, 0, 0);
  sync();
  try {
    await load();
    sync();
  } catch {
    $('teeNote').textContent = 'Não consegui carregar a camiseta. Confira a internet e abra de novo.';
  }
  redraw();
}

/** JPG da camiseta, para mandar ao cliente. */
export async function teePicture() {
  const before = view;
  view = { z: 1, x: 0, y: 0 }; // a foto é sempre da camiseta inteira
  draw(1500);
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  view = before;
  draw();
  return blob;
}

/** Zoom de 1 a 8, mantendo parado o ponto (fx, fy) da tela, de 0 a 1. */
function zoomTo(z, fx = 0.5, fy = 0.5) {
  const next = Math.max(1, Math.min(8, z));
  look(next, view.x + fx / view.z - fx / next, view.y + fy / view.z - fy / next);
}
function look(z, x, y) {
  const limit = (v) => Math.max(0, Math.min(1 - 1 / z, v));
  view = { z, x: limit(x), y: limit(y) };
  $('teeZoom').textContent = `${Math.round(z * 100)}%`;
  redraw();
}
$('teeIn').addEventListener('click', () => zoomTo(view.z * 1.5));
$('teeOut').addEventListener('click', () => zoomTo(view.z / 1.5));
$('teeFit').addEventListener('click', () => look(1, 0, 0));
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const box = canvas.getBoundingClientRect();
    zoomTo(view.z * Math.exp(-(e.deltaMode ? e.deltaY * 30 : e.deltaY) / 400), (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  },
  { passive: false },
);

/** Liga um campo de número da janela. */
function numeric(id, min, max, apply) {
  const el = $(id);
  el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
  el.addEventListener('change', () => {
    const v = Number(el.value.trim().replace(',', '.'));
    if (v >= min && v <= max) apply(v);
  });
  el.addEventListener('blur', () => setTimeout(() => api && sync()));
}
numeric('teeChest', 20, 90, (v) => api.setLook({ size: 'custom', chest: v }));
numeric('teeWNum', 1, 90, (v) => api.setWidth(v));

for (const b of document.querySelectorAll('[data-tee]')) b.addEventListener('click', () => api.setLook({ color: b.dataset.tee }));
$('teeColor').addEventListener('change', () => api.setLook({ color: $('teeColor').value }));
$('teeSize').addEventListener('change', () => {
  const size = $('teeSize').value;
  if (size !== 'custom') return api.setLook({ size });
  api.setLook({ size, chest: chestOf(api.look()) });
  $('teeChest').select();
});
$('teeW').addEventListener('input', () => {
  const art = api.art();
  live = { ...(art.tee ?? { x: 0, y: 0 }), w: Number($('teeW').value) };
  $('teeWNum').value = decimal(live.w);
  redraw();
});
$('teeW').addEventListener('change', () => {
  live = null;
  api.setWidth(Number($('teeW').value));
});
$('teeRecipe').addEventListener('change', () => api.applyRecipe($('teeRecipe').value));
$('teeMatch').addEventListener('click', () => api.match(api.look().color));
$('teeCenter').addEventListener('click', () => api.place({ x: 0, y: 0 }));
$('teeClose').addEventListener('click', () => $('tee').close());
$('tee').addEventListener('close', () => {
  look(1, 0, 0);
  ink = null;
  live = null;
});
new ResizeObserver(redraw).observe(canvas);

const fingers = new Map();
let grab = null; // { x, y, from } move a arte; { x, y, pan } move a vista
let pinch = null;
const cmPerPx = () => (SPAN * scaleOf()) / canvas.getBoundingClientRect().width / view.z;

/** Se o ponto da tela está sobre a arte. */
function onArt(e) {
  const art = api.art();
  const at = art.tee ?? { x: 0, y: 0 };
  const box = canvas.getBoundingClientRect();
  const x = ((e.clientX - box.left) / box.width / view.z + view.x - 0.5) * SPAN * scaleOf() - at.x;
  const y = (TOP - MIDDLE - (0.5 - view.y - (e.clientY - box.top) / box.height / view.z) * SPAN) * scaleOf() - at.y;
  return Math.abs(x) < art.w / 2 + 1 && y > -1 && y < art.w * art.ratio + 1;
}
const spread = () => {
  const [a, b] = [...fingers.values()];
  return { gap: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

canvas.addEventListener('pointerdown', (e) => {
  if (!api?.art()) return;
  canvas.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 2) {
    grab = live = null;
    pinch = { ...spread(), z: view.z };
  } else if (fingers.size === 1) {
    const start = { x: e.clientX, y: e.clientY };
    grab = onArt(e) ? { ...start, from: api.art().tee ?? { x: 0, y: 0 } } : { ...start, pan: view };
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const box = canvas.getBoundingClientRect();
  if (pinch && fingers.size === 2) {
    const now = spread();
    look(view.z, view.x - (now.x - pinch.x) / box.width / view.z, view.y - (now.y - pinch.y) / box.width / view.z);
    Object.assign(pinch, { x: now.x, y: now.y });
    zoomTo((pinch.z * now.gap) / pinch.gap, (now.x - box.left) / box.width, (now.y - box.top) / box.height);
  } else if (grab?.pan) {
    look(view.z, grab.pan.x - (e.clientX - grab.x) / box.width / view.z, grab.pan.y - (e.clientY - grab.y) / box.height / view.z);
  } else if (grab) {
    const k = cmPerPx();
    let x = grab.from.x + (e.clientX - grab.x) * k;
    if (Math.abs(x) < 0.7) x = 0; // gruda no centro
    live = { x: Math.max(-30, Math.min(30, x)), y: Math.max(-8, Math.min(55, grab.from.y + (e.clientY - grab.y) * k)) };
    redraw();
  }
});
const drop = (e) => {
  if (!fingers.delete(e.pointerId)) return;
  if (!fingers.size) pinch = null;
  const moved = live;
  grab = live = null;
  if (moved && e.type === 'pointerup') api.place(moved);
  else redraw();
};
canvas.addEventListener('pointerup', drop);
canvas.addEventListener('pointercancel', drop);
canvas.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step) return;
  e.preventDefault();
  const from = api.art().tee ?? { x: 0, y: 0 };
  api.place({ x: from.x + step[0], y: from.y + step[1] });
});
