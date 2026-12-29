// Funções puras do editor: medidas, encaixe, remoção de fundo e PNG.
// Não usam a página, então rodam no navegador, em um worker ou no Node.
import { TEXTURE_SIDE, texture } from './finish.js';

export const DPI = 300;
export const cmToPx = (cm, dpi = DPI) => Math.round((cm / 2.54) * dpi);
export const effectiveDpi = (px, cm) => Math.round((px * 2.54) / cm);

const EPS = 1e-6;

/** Tamanho que a peça ocupa na folha, já considerando a rotação. */
export const footprint = (art, rot) => {
  const h = art.w * art.ratio;
  return rot % 180 ? { w: h, h: art.w } : { w: art.w, h };
};

/**
 * Encaixa peças em um rolo de largura `sheetW`, gastando o menor comprimento que achar.
 * `items` = [{ id, w, h }] em cm. Testa várias ordens e giros e fica com a melhor;
 * o sorteio tem semente fixa, então a mesma folha sai sempre igual.
 * Devolve posições por id e os ids que não cabem na largura.
 */
export function pack(items, sheetW, gap, allowRotate = true) {
  // Girar uma peça quadrada não economiza nada.
  const turnsOf = (it) => (allowRotate && Math.abs(it.w - it.h) > 0.02 * it.w ? [0, 90] : [0]);
  const long = (it) => Math.max(it.w, it.h);
  const bySize = [...items].sort((a, b) => long(b) - long(a) || b.w * b.h - a.w * a.h);
  const byHeight = [...items].sort((a, b) => b.h - a.h || b.w - a.w);
  const byArea = [...items].sort((a, b) => b.w * b.h - a.w * a.h);
  let best = null;
  const attempt = (order, turns) => {
    const r = packOnce(order, sheetW, gap, turns);
    if (!best || r.tooBig.length < best.tooBig.length || (r.tooBig.length === best.tooBig.length && r.length < best.length - EPS)) best = r;
  };
  for (const order of [bySize, byHeight, byArea]) attempt(order, turnsOf);

  let seed = 12345;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const usable = sheetW - 2 * gap;
  const rounds = items.length < 2 ? 0 : Math.min(150, Math.floor(20000 / items.length ** 2));
  for (let k = 0; k < rounds; k++) {
    const weight = new Map(items.map((it) => [it.id, long(it) * (0.6 + random() * 0.8)]));
    const turn = new Map(
      items.map((it) => {
        if (turnsOf(it).length < 2 || random() < 0.4) return [it.id, turnsOf(it)];
        const rot = random() < 0.5 ? 0 : 90;
        // Só fixa um giro que caiba na largura.
        return [it.id, (rot ? it.h : it.w) <= usable + EPS ? [rot] : turnsOf(it)];
      }),
    );
    attempt([...items].sort((a, b) => weight.get(b.id) - weight.get(a.id)), (it) => turn.get(it.id));
  }
  return { placed: best.placed, tooBig: best.tooBig };
}

/** Uma tentativa ("skyline"): cada peça vai para onde termina mais perto do início do rolo. */
function packOnce(order, sheetW, gap, turns) {
  const usable = sheetW - gap; // cada peça leva um espaço à direita e embaixo
  let sky = [{ x: 0, y: 0, w: usable }];
  let length = 0;
  const placed = new Map();
  const tooBig = [];

  for (const it of order) {
    let best = null;
    for (const rot of turns(it)) {
      const w = (rot ? it.h : it.w) + gap;
      const h = (rot ? it.w : it.h) + gap;
      for (let i = 0; i < sky.length; i++) {
        const x = sky[i].x;
        if (x + w > usable + EPS) break;
        let y = 0;
        for (let j = i; j < sky.length && sky[j].x < x + w - EPS; j++) y = Math.max(y, sky[j].y);
        const end = y + h;
        if (!best || end < best.end - EPS) best = { x, y, w, end, rot };
      }
    }
    if (!best) {
      tooBig.push(it.id);
      continue;
    }
    placed.set(it.id, { x: best.x + gap, y: best.y + gap, rot: best.rot });
    length = Math.max(length, best.end);
    sky = raise(sky, best);
  }
  return { placed, tooBig, length };
}

function raise(sky, { x, w, end }) {
  const out = [];
  let added = false;
  for (const s of sky) {
    const right = s.x + s.w;
    if (s.x < x - EPS) out.push({ x: s.x, y: s.y, w: Math.min(right, x) - s.x });
    if (!added && right > x + EPS) {
      out.push({ x, y: end, w });
      added = true;
    }
    if (right > x + w + EPS) {
      const from = Math.max(s.x, x + w);
      out.push({ x: from, y: s.y, w: right - from });
    }
  }
  return out;
}

export const overlaps = (a, b) =>
  a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;

/** Cor mais comum na borda da imagem e quanto da borda ela ocupa (0 a 1). */
export function borderColor({ data, width, height }) {
  const bins = new Map();
  let total = 0;
  const add = (x, y) => {
    const i = (y * width + x) * 4;
    total++;
    if (data[i + 3] < 250) return;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const b = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++;
    b.r += data[i];
    b.g += data[i + 1];
    b.b += data[i + 2];
    bins.set(key, b);
  };
  for (let x = 0; x < width; x++) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    add(0, y);
    add(width - 1, y);
  }
  let top = null;
  for (const b of bins.values()) if (!top || b.n > top.n) top = b;
  if (!top) return null;
  return {
    color: [top.r / top.n, top.g / top.n, top.b / top.n].map(Math.round),
    share: top.n / total,
  };
}

/**
 * Remove um fundo liso, alterando `img.data`. Parte das bordas e, com `holes`,
 * também limpa áreas fechadas da mesma cor. Suaviza o contorno e tira dele a
 * cor do fundo, para não sobrar halo na estampa.
 */
export function removeFlatBackground(img, { tolerance = 24, holes = false } = {}) {
  const bg = borderColor(img);
  if (!bg) return false;
  const { data, width, height } = img;
  const [r, g, b] = bg.color;
  const n = width * height;
  const dist = (p) => {
    const i = p * 4;
    return Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b));
  };
  const out = new Uint8Array(n);

  if (holes) {
    for (let p = 0; p < n; p++) if (dist(p) <= tolerance) out[p] = 1;
  } else {
    const stack = new Int32Array(n);
    let top = 0;
    const visit = (p) => {
      if (!out[p] && (data[p * 4 + 3] === 0 || dist(p) <= tolerance)) {
        out[p] = 1;
        stack[top++] = p;
      }
    };
    for (let x = 0; x < width; x++) {
      visit(x);
      visit(n - width + x);
    }
    for (let y = 0; y < height; y++) {
      visit(y * width);
      visit(y * width + width - 1);
    }
    while (top) {
      const p = stack[--top];
      const x = p % width;
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
      if (p >= width) visit(p - width);
      if (p < n - width) visit(p + width);
    }
  }

  // Contorno: estima quanto de fundo há em cada pixel vizinho da área removida.
  const edges = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (out[p]) continue;
      const touches =
        (x > 0 && out[p - 1]) ||
        (x < width - 1 && out[p + 1]) ||
        (y > 0 && out[p - width]) ||
        (y < height - 1 && out[p + width]);
      if (!touches) continue;
      let ref = 1;
      for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy++) {
        for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx++) {
          const q = yy * width + xx;
          if (!out[q]) ref = Math.max(ref, dist(q));
        }
      }
      edges.push(p, dist(p) / ref);
    }
  }
  for (let k = 0; k < edges.length; k += 2) {
    const i = edges[k] * 4;
    const a = Math.max(edges[k + 1], 0.02);
    data[i] = (data[i] - (1 - a) * r) / a;
    data[i + 1] = (data[i + 1] - (1 - a) * g) / a;
    data[i + 2] = (data[i + 2] - (1 - a) * b) / a;
    data[i + 3] *= a;
  }
  for (let p = 0; p < n; p++) if (out[p]) data[p * 4 + 3] = 0;
  return true;
}

/** Diz se um pixel semitransparente é só o contorno suave entre a arte e o vazio. */
function isSoftEdge({ data, width, height }, x, y) {
  let clear = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
  let solid = false;
  for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy++) {
    for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx++) {
      const a = data[(yy * width + xx) * 4 + 3];
      if (a < 6) clear = true;
      else if (a >= 250) solid = true;
      if (clear && solid) return true;
    }
  }
  return false;
}

/**
 * Tira a semitransparência. `cut` (0 a 255) maior limpa mais. Modos:
 * - soft: resolve sombras e degradês, mas preserva o contorno suave da arte.
 * - medium: todo pixel fica totalmente visível ou transparente.
 * - strong: como medium, e ainda apara 1 pixel do contorno, onde costuma haver halo.
 */
export function cleanAlpha(img, { mode = 'medium', cut = 128 } = {}) {
  const { data, width, height } = img;
  const n = width * height;
  const next = new Uint8ClampedArray(n);
  for (let p = 0; p < n; p++) {
    const a = data[p * 4 + 3];
    const keep =
      mode === 'soft' && a >= 6 && a < 250 && isSoftEdge(img, p % width, Math.floor(p / width));
    next[p] = keep ? a : a < Math.max(1, cut) ? 0 : 255;
  }
  for (let p = 0; p < n; p++) {
    let a = next[p];
    if (mode === 'strong' && a) {
      const x = p % width;
      const inside =
        x > 0 && x < width - 1 && p >= width && p < n - width && next[p - 1] && next[p + 1] && next[p - width] && next[p + width];
      if (!inside) a = 0;
    }
    data[p * 4 + 3] = a;
  }
}

// Ordem em que os pixels de uma célula recebem tinta, para que a área coberta
// seja igual ao tom pedido. O ponto cresce e se inverte depois de 50%.
const CELL = 64;
const wave = (i) => Math.cos((2 * Math.PI * (i + 0.5)) / CELL);
const away = (i) => Math.abs((((i + 0.5) / CELL + 0.5) % 1) - 0.5);
const SHAPES = {
  round: (u, v) => wave(u) + wave(v),
  ellipse: (u, v) => wave(u) + 0.6 * wave(v),
  line: (u, v) => wave(v) + 0.01 * wave(u),
  square: (u, v) => -Math.max(away(u), away(v)),
};
const cells = {};
function cellOf(shape) {
  if (cells[shape]) return cells[shape];
  const order = Array.from({ length: CELL * CELL }, (_, i) => i);
  const height = order.map((i) => SHAPES[shape](i % CELL, Math.floor(i / CELL)));
  order.sort((a, b) => height[b] - height[a]);
  const rank = new Float32Array(order.length);
  order.forEach((cell, k) => (rank[cell] = (k + 0.5) / order.length));
  return (cells[shape] = rank);
}

/**
 * Retícula (halftone): troca transparência por pontos sólidos.
 * - fade: só sombras, brilhos e degradês transparentes viram pontos.
 * - full: a arte toda; o que se aproxima da cor `shirt` some, e a camiseta aparece.
 * - color: como full, mas cada canal vira pontos de cor pura (até 7 cores), que o olho mistura.
 *   Feito para camiseta preta ou branca.
 * `ink` abaixo de 1 põe menos tinta, acima de 1 põe mais.
 */
export function halftone(img, { mode = 'fade', dpi = DPI, lpi = 40, angle = 22.5, shirt = [0, 0, 0], ink = 1, shape = 'round' } = {}) {
  const grain = shape === 'grain' ? texture('dots') : null;
  const cell = grain ? null : cellOf(shape);
  const speed = (8 * lpi) / dpi; // o ladrilho tem um grão a cada 8 pixels
  const { data, width, height } = img;
  const period = dpi / lpi;
  const t = (angle * Math.PI) / 180;
  const ux = (Math.cos(t) / period) * CELL;
  const uy = (Math.sin(t) / period) * CELL;
  const far = Math.max(...shirt.map((c) => Math.max(c, 255 - c)));
  const dark = Math.max(...shirt) < 64;
  const light = Math.min(...shirt) > 191;
  // Quanto a cor se afasta da camiseta. O que é ainda mais escuro que uma camiseta escura,
  // ou mais claro que uma clara, conta como camiseta: imprimir ali só gastaria tinta.
  const apart = (v, c) => (dark ? v - c : light ? c - v : Math.abs(v - c));
  const additive = 0.299 * shirt[0] + 0.587 * shirt[1] + 0.114 * shirt[2] < 128;
  // Pontos ou furos minúsculos não seguram na impressão.
  const safe = (tone) => (tone < 0.05 ? 0 : tone > 0.95 ? 1 : tone);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const alpha = data[i + 3] / 255;
      if (!alpha) continue;
      const u = Math.floor(x * ux + y * uy) & (CELL - 1);
      const v = Math.floor(y * ux - x * uy) & (CELL - 1);
      const limit = grain ? grain[((y * speed) & (TEXTURE_SIDE - 1)) * TEXTURE_SIDE + ((x * speed) & (TEXTURE_SIDE - 1))] : cell[v * CELL + u];
      if (mode === 'color') {
        // Os três canais usam a mesma célula, então os pontos ficam um sobre o outro.
        let any = false;
        for (let c = 0; c < 3; c++) {
          const s = shirt[c];
          const tone = additive ? (data[i + c] - s) / (255 - s || 1) : (s - data[i + c]) / (s || 1);
          const on = safe(Math.max(0, tone) ** (1 / ink) * alpha) > limit;
          data[i + c] = on === additive ? 255 : 0;
          any ||= on;
        }
        data[i + 3] = any ? 255 : 0;
        continue;
      }
      let tone = alpha;
      if (mode === 'full') {
        const d = Math.max(0, apart(data[i], shirt[0]), apart(data[i + 1], shirt[1]), apart(data[i + 2], shirt[2])) / far;
        if (d > 0) {
          // A tinta fica mais viva para compensar a camiseta entre os pontos.
          for (let c = 0; c < 3; c++) data[i + c] = shirt[c] + (data[i + c] - shirt[c]) / d;
        }
        tone *= Math.min(1, d) ** (1 / ink);
      }
      data[i + 3] = safe(tone) > limit ? 255 : 0;
    }
  }
}

/** DPI gravado em um PNG ou JPG, ou null. É só um metadado, não mede qualidade. */
export function readDpi(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.byteLength > 32 && v.getUint32(0) === 0x89504e47) {
    for (let at = 8; at + 12 <= v.byteLength; at += v.getUint32(at) + 12) {
      const type = v.getUint32(at + 4);
      if (type === 0x70485973 && at + 17 <= v.byteLength) {
        const perMeter = v.getUint32(at + 8);
        return v.getUint8(at + 16) === 1 && perMeter ? Math.round(perMeter * 0.0254) : null;
      }
      if (type === 0x49444154) return null;
    }
  } else if (v.byteLength > 20 && v.getUint32(0) === 0xffd8ffe0 && v.getUint32(6) === 0x4a464946) {
    const x = v.getUint16(14);
    if (v.getUint8(13) === 1 && x > 1) return x;
    if (v.getUint8(13) === 2 && x > 1) return Math.round(x * 2.54);
  }
  return null;
}

/** Retângulo da área visível da arte, ou null se ela estiver toda transparente. */
export function visibleBox({ data, width, height }) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (!data[i]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Distância de cada pixel até o alvo mais próximo (aproximação chamfer 3-4). */
function distanceTo(isTarget, width, height, outsideIsTarget) {
  const W = width + 2;
  const d = new Float32Array(W * (height + 2)).fill(outsideIsTarget ? 0 : 1e9);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) d[(y + 1) * W + x + 1] = isTarget(p) ? 0 : 1e9;
  }
  const S = 1;
  const D = 4 / 3;
  for (let y = 1; y <= height; y++) {
    for (let i = y * W + 1, end = i + width; i < end; i++) {
      if (d[i]) d[i] = Math.min(d[i], d[i - 1] + S, d[i - W] + S, d[i - W - 1] + D, d[i - W + 1] + D);
    }
  }
  for (let y = height; y >= 1; y--) {
    for (let i = y * W + width, end = i - width; i > end; i--) {
      if (d[i]) d[i] = Math.min(d[i], d[i + 1] + S, d[i + W] + S, d[i + W + 1] + D, d[i + W - 1] + D);
    }
  }
  return (p) => d[(((p / width) | 0) + 1) * W + (p % width) + 1];
}

/** Distância exata até o alvo mais próximo, para contornos redondos de verdade. */
function exactDistance(isTarget, width, height) {
  const INF = 1e12;
  const grid = new Float32Array(width * height);
  for (let p = 0; p < grid.length; p++) grid[p] = isTarget(p) ? 0 : INF;
  const size = Math.max(width, height);
  const f = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);
  const pass = (start, step, n) => {
    for (let i = 0; i < n; i++) f[i] = grid[start + i * step];
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
      }
      v[++k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      grid[start + q * step] = (q - v[k]) ** 2 + f[v[k]];
    }
  };
  for (let x = 0; x < width; x++) pass(x, width, height);
  for (let y = 0; y < height; y++) pass(y * width, 1, width);
  for (let p = 0; p < grid.length; p++) grid[p] = Math.sqrt(grid[p]);
  return grid;
}

/** Níveis (preto e branco), saturação de -100 a 100 e nitidez de 0 a 100. */
export function adjustColor({ data, width, height }, { black = 0, white = 255, sat = 0, sharp = 0 }) {
  if (black > 0 || white < 255 || sat) {
    const level = Uint8ClampedArray.from({ length: 256 }, (_, v) => ((v - black) * 255) / Math.max(1, white - black));
    const k = 1 + sat / 100;
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const r = level[data[i]];
      const g = level[data[i + 1]];
      const b = level[data[i + 2]];
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      data[i] = gray + (r - gray) * k;
      data[i + 1] = gray + (g - gray) * k;
      data[i + 2] = gray + (b - gray) * k;
    }
  }
  if (sharp > 0) {
    const src = data.slice();
    const amount = sharp / 50;
    const row = width * 4;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        if (!src[i + 3]) continue;
        // Vizinhos transparentes não têm cor de verdade, então não entram na conta.
        const near = [];
        if (x > 0 && src[i - 1] > 128) near.push(i - 4);
        if (x < width - 1 && src[i + 7] > 128) near.push(i + 4);
        if (y > 0 && src[i - row + 3] > 128) near.push(i - row);
        if (y < height - 1 && src[i + row + 3] > 128) near.push(i + row);
        if (!near.length) continue;
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (const j of near) sum += src[j + c];
          data[i + c] = src[i + c] + (src[i + c] - sum / near.length) * amount;
        }
      }
    }
  }
}

/** Mede as ilhas de pixels visíveis. Chama `each(pixels)` com os índices de cada uma. */
function eachIsland({ data, width, height }, each) {
  const n = width * height;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (seen[s] || !data[s * 4 + 3]) continue;
    let end = 0;
    queue[end++] = s;
    seen[s] = 1;
    for (let at = 0; at < end; at++) {
      const p = queue[at];
      const x = p % width;
      for (let dy = -width; dy <= width; dy += width) {
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || x + dx >= width) continue;
          const q = p + dy + dx;
          if (q < 0 || q >= n || seen[q] || !data[q * 4 + 3]) continue;
          seen[q] = 1;
          queue[end++] = q;
        }
      }
    }
    each(queue.subarray(0, end));
  }
}

const discArea = (diameter) => (Math.PI * diameter * diameter) / 4;

/** Conta ilhas menores que um ponto de `diameter` pixels, e a área delas. */
export function countSpecks(img, diameter) {
  let count = 0;
  let area = 0;
  let total = 0;
  eachIsland(img, (pixels) => {
    total += pixels.length;
    if (pixels.length >= discArea(diameter)) return;
    count++;
    area += pixels.length;
  });
  return { count, share: total ? area / total : 0 };
}

/** Apaga pontos soltos menores que `diameter` pixels. */
export function removeSpecks(img, diameter) {
  const limit = discArea(diameter);
  eachIsland(img, (pixels) => {
    if (pixels.length < limit) for (const p of pixels) img.data[p * 4 + 3] = 0;
  });
}

/** Engrossa só os traços com menos de `minPx`, usando a cor deles. */
export function thickenFine(img, minPx) {
  const { data, width, height } = img;
  const { map } = analyze(img, minPx);
  const depth = distanceTo((p) => data[p * 4 + 3] < 128, width, height, true);
  const src = data.slice();
  const r = minPx / 2;
  const reach = Math.ceil(r);
  for (let p = 0; p < map.length; p++) {
    if (map[p] !== FINE) continue;
    const x = p % width;
    const y = (p - x) / width;
    const d = depth(p);
    // Só o miolo do traço espalha tinta, para a grossura final ser a pedida.
    if ((x > 0 && depth(p - 1) > d) || (x < width - 1 && depth(p + 1) > d)) continue;
    if ((y > 0 && depth(p - width) > d) || (y < height - 1 && depth(p + width) > d)) continue;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (dx * dx + dy * dy > r * r || xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const q = (yy * width + xx) * 4;
        if (src[q + 3] >= 250) continue;
        for (let c = 0; c < 3; c++) data[q + c] = src[p * 4 + c];
        data[q + 3] = 255;
      }
    }
  }
}

/** Contorno sólido por trás da arte, com `size` pixels de largura. */
export function addOutline({ data, width, height }, size, color) {
  const far = exactDistance((p) => data[p * 4 + 3] >= 128, width, height);
  for (let p = 0, i = 0; p < far.length; p++, i += 4) {
    const under = Math.max(0, Math.min(1, size + 0.5 - far[p]));
    if (!under) continue;
    const a = data[i + 3] / 255;
    const out = a + under * (1 - a);
    for (let c = 0; c < 3; c++) data[i + c] = (data[i + c] * a + color[c] * under * (1 - a)) / out;
    data[i + 3] = out * 255;
  }
}

/**
 * Trabalha com uma cor da arte. 'drop' tira essa cor, para a camiseta aparecer no lugar.
 * 'keep' deixa só ela, para levar a outro filme, como glitter, foil ou puff.
 * Devolve que parte da arte tinha a cor, de 0 a 1.
 */
export function pickColor({ data }, { mode, color, tolerance }) {
  let visible = 0;
  let found = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    visible++;
    const near = Math.max(Math.abs(data[i] - color[0]), Math.abs(data[i + 1] - color[1]), Math.abs(data[i + 2] - color[2])) <= tolerance;
    if (near) found++;
    if (near === (mode === 'drop')) data[i + 3] = 0;
  }
  return visible ? found / visible : 0;
}

/** Brilho em volta da arte, que some aos poucos até `size` pixels. */
export function addGlow({ data, width, height }, size, color) {
  const far = exactDistance((p) => data[p * 4 + 3] >= 128, width, height);
  for (let p = 0, i = 0; p < far.length; p++, i += 4) {
    if (far[p] > size) continue;
    const under = Math.max(0.01, 0.95 * (1 - far[p] / size) ** 1.4);
    const a = data[i + 3] / 255;
    const out = a + under * (1 - a);
    for (let c = 0; c < 3; c++) data[i + c] = (data[i + c] * a + color[c] * under * (1 - a)) / out;
    data[i + 3] = out * 255;
  }
}

/** As cores que mais aparecem na arte, da maior área para a menor, sem repetir parecidas. */
export function palette({ data }, { skip = null, count = 8 } = {}) {
  const seen = new Map();
  const far = (a, b) => Math.max(...a.map((c, k) => Math.abs(c - b[k])));
  const step = Math.max(1, Math.floor(data.length / 4 / 100000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    if (data[i + 3] < 128) continue;
    if (skip && far(skip, [data[i], data[i + 1], data[i + 2]]) < 48) continue;
    const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5);
    const sum = seen.get(key) ?? [0, 0, 0, 0];
    for (let k = 0; k < 3; k++) sum[k] += data[i + k];
    sum[3]++;
    seen.set(key, sum);
  }
  const found = [];
  for (const sum of [...seen.values()].sort((a, b) => b[3] - a[3])) {
    const color = sum.slice(0, 3).map((v) => Math.round(v / sum[3]));
    if (found.every((other) => far(other, color) > 48)) found.push(color);
    if (found.length === count) break;
  }
  return found;
}

/** A cor que mais aparece na arte, sem contar a do fundo. */
export const mainColor = (img, skip = null) => palette(img, { skip, count: 1 })[0] ?? null;

export const SEMI = 1;
export const FINE = 2;

/**
 * Procura o que costuma falhar na impressão DTF.
 * - SEMI: sombra, brilho ou degradê transparente. O contorno suave normal não conta.
 * - FINE: traço ou ponto mais fino que `minPx`.
 * Devolve um mapa com a marca de cada pixel e quanto da área visível cada uma ocupa.
 */
export function analyze(img, minPx) {
  const { data, width, height } = img;
  const n = width * height;
  const map = new Uint8Array(n);
  let visible = 0;
  let semi = 0;
  let fine = 0;

  // A espessura é medida onde a arte está mais visível que transparente.
  const toClear = distanceTo((p) => data[p * 4 + 3] < 128, width, height, true);
  const core = new Uint8Array(n);
  for (let p = 0; p < n; p++) if (2 * toClear(p) >= minPx) core[p] = 1;
  const toCore = distanceTo((p) => core[p] === 1, width, height, false);
  const reach = (minPx / 2) * 1.5 + 1; // folga para não marcar cantos retos

  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      const a = data[p * 4 + 3];
      if (!a) continue;
      visible++;
      if (a >= 128 && toCore(p) > reach) {
        map[p] = FINE;
        fine++;
      } else if (a >= 6 && a < 250 && !isSoftEdge(img, x, y)) {
        map[p] = SEMI;
        semi++;
      }
    }
  }
  return { map, semi: visible ? semi / visible : 0, fine: visible ? fine / visible : 0 };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export function crc32(bytes, from = 0, to = bytes.length) {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

function chunk(type, body) {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(out.length - 4, crc32(out, 4, out.length - 4));
  return out;
}

/**
 * Gera um PNG transparente por faixas. A folha inteira nunca fica em um canvas,
 * porque um metro de filme em 300 DPI passa do limite de muitos celulares.
 * `drawBand(y, h)` devolve os pixels RGBA daquela faixa.
 */
export async function encodePng({ width, height, dpi = DPI, bandHeight = 256, drawBand, onProgress }) {
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head.set([8, 6, 0, 0, 0], 8);
  const phys = new Uint8Array(9);
  const pv = new DataView(phys.buffer);
  const perMeter = Math.round(dpi / 0.0254);
  pv.setUint32(0, perMeter);
  pv.setUint32(4, perMeter);
  phys[8] = 1;

  const parts = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', head),
    chunk('sRGB', Uint8Array.of(0)),
    chunk('pHYs', phys),
  ];

  const zip = new CompressionStream('deflate');
  const reader = zip.readable.getReader();
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      parts.push(chunk('IDAT', value));
    }
  })();

  const writing = (async () => {
    const writer = zip.writable.getWriter();
    const stride = width * 4;
    let prev = new Uint8Array(stride);
    for (let y = 0; y < height; y += bandHeight) {
      const h = Math.min(bandHeight, height - y);
      const px = await drawBand(y, h);
      const raw = new Uint8Array((stride + 1) * h);
      for (let row = 0; row < h; row++) {
        const line = px.subarray(row * stride, (row + 1) * stride);
        const at = row * (stride + 1);
        raw[at] = 2; // filtro "Up": guarda a diferença para a linha de cima
        for (let i = 0; i < stride; i++) raw[at + 1 + i] = line[i] - prev[i];
        prev = line;
      }
      await writer.write(raw);
      onProgress?.((y + h) / height);
    }
    await writer.close();
  })();

  await Promise.all([reading, writing]);
  parts.push(chunk('IEND', new Uint8Array(0)));
  return new Blob(parts, { type: 'image/png' });
}
