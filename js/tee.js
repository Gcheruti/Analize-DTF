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
export const TEE_SIZES = { kids: 40, P: 50, M: 53, G: 56, GG: 60, XG: 65 };

let parts = null; // { size, light, area, bend }
let api = null; // funções do editor
let shirt = null; // camiseta já pintada, sem a arte
let shirtKey = '';
let ink = null; // { data, w, h, key } arte reduzida
let live = null; // posição durante o arraste
let queued = false;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

async function read(name, size) {
  const img = new Image();
  img.src = new URL(`../img/${name}`, import.meta.url);
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const k = c.getContext('2d', { willReadFrequently: true });
  k.imageSmoothingQuality = 'high';
  k.drawImage(img, 0, 0, size, size);
  return k.getImageData(0, 0, size, size).data;
}

/** Celular usa uma versão menor, que já enche a tela dele. */
async function load() {
  const css = Math.min(canvas.parentElement.clientWidth, canvas.parentElement.clientHeight);
  const size = css * (window.devicePixelRatio || 1) > 1000 ? 1500 : 1000;
  if (parts?.size === size) return;
  const [light, area, bend] = await Promise.all([read('camiseta-luz.jpg', size), read('camiseta-areas.png', size), read('camiseta-dobras.png', size)]);
  parts = { size, light, area, bend };
  shirtKey = '';
}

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

const scaleOf = () => TEE_SIZES[api.look().size] / CHEST;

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
  if (dotted) w = Math.min(1600, w * 2);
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

function draw() {
  queued = false;
  if (!parts || !$('tee').open) return;
  const { size, light, area, bend } = parts;
  const { color } = api.look();
  if (shirtKey !== color + size) {
    shirt = paintShirt(color);
    shirtKey = color + size;
  }
  if (canvas.width !== size) canvas.width = canvas.height = size;
  g.putImageData(shirt, 0, 0);

  const art = api.art();
  if (!art) return;
  const at = live ?? art.tee ?? { x: 0, y: 0 };
  const scale = scaleOf();
  const w = live?.w ?? art.w;
  const h = w * art.ratio;
  const pxcm = size / SPAN / scale; // pixels por cm de verdade
  shrink(api.work(art), api.key(art), Math.max(8, Math.min(1600, Math.round(w * pxcm))), Boolean(art.ht));

  const left = at.x - w / 2;
  const top = TOP * scale - at.y;
  const clampPx = (v) => Math.max(0, Math.min(size, v));
  const x0 = clampPx(Math.floor(size / 2 + (left - 1.5) * pxcm));
  const x1 = clampPx(Math.ceil(size / 2 + (left + w + 1.5) * pxcm));
  const y0 = clampPx(Math.floor(size / 2 + (MIDDLE * scale - top - 1.5) * pxcm));
  const y1 = clampPx(Math.ceil(size / 2 + (MIDDLE * scale - top + h + 1.5) * pxcm));
  if (x1 <= x0 || y1 <= y0) return;
  const patch = g.getImageData(x0, y0, x1 - x0, y1 - y0);
  const out = patch.data;
  const src = ink.data;
  for (let y = y0, o = 0; y < y1; y++) {
    for (let x = x0; x < x1; x++, o += 4) {
      const i = (y * size + x) * 4;
      const cover = (area[i + 2] / 255) * (1 - area[i + 1] / 255);
      if (!cover) continue;
      const cx = ((x + 0.5) / size - 0.5) * SPAN + (bend[i] - 128) / 127;
      const cy = MIDDLE + (0.5 - (y + 0.5) / size) * SPAN + (bend[i + 1] - 128) / 127;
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
  if (!queued) requestAnimationFrame(draw);
  queued = true;
};

function sync() {
  const art = api.art();
  if (!art) return;
  const { color, size } = api.look();
  $('teeTitle').textContent = art.name;
  $('teeColor').value = color;
  $('teeSize').value = size;
  const swatches = [...document.querySelectorAll('[data-tee]')];
  for (const b of swatches) b.setAttribute('aria-pressed', b.dataset.tee === color);
  $('teeW').value = art.w;
  $('teeWText').textContent = `${art.w.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} cm`;
  $('teeRecipe').value = art.recipe ?? 'auto';
  const other = api.canMatch(art, color);
  $('teeMatch').hidden = !other;
  if (parts) $('teeNote').textContent = other ? 'Esta arte foi vazada para outra cor de camiseta. Toque em "Vazar esta cor na arte" para ajustar.' : 'Arraste a arte para mudar de lugar.';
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
export const teePicture = () => new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));

for (const b of document.querySelectorAll('[data-tee]')) b.addEventListener('click', () => api.setLook({ color: b.dataset.tee }));
$('teeColor').addEventListener('change', () => api.setLook({ color: $('teeColor').value }));
$('teeSize').addEventListener('change', () => api.setLook({ size: $('teeSize').value }));
$('teeW').addEventListener('input', () => {
  const art = api.art();
  live = { ...(art.tee ?? { x: 0, y: 0 }), w: Number($('teeW').value) };
  $('teeWText').textContent = `${live.w.toLocaleString('pt-BR')} cm`;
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
  ink = null;
  live = null;
});
new ResizeObserver(redraw).observe(canvas);

let grab = null;
const cmPerPx = () => (SPAN * scaleOf()) / canvas.getBoundingClientRect().width;
canvas.addEventListener('pointerdown', (e) => {
  if (!api?.art() || !e.isPrimary) return;
  canvas.setPointerCapture(e.pointerId);
  grab = { x: e.clientX, y: e.clientY, from: api.art().tee ?? { x: 0, y: 0 } };
});
canvas.addEventListener('pointermove', (e) => {
  if (!grab || !e.isPrimary) return;
  const k = cmPerPx();
  let x = grab.from.x + (e.clientX - grab.x) * k;
  if (Math.abs(x) < 0.7) x = 0; // gruda no centro
  live = { x: Math.max(-30, Math.min(30, x)), y: Math.max(-8, Math.min(55, grab.from.y + (e.clientY - grab.y) * k)) };
  redraw();
});
const drop = (e) => {
  if (!grab) return;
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
