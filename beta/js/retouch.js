// Retoques nos pixels da arte: pincel, borracha, carimbo, recuperação, desfoque e outros.
// Cada retoque é um objeto simples (`op`), sempre refeito do mesmo jeito a partir dele.
// Assim dá para desfazer, esconder ou apagar um retoque sem perder os outros.
// As funções só mexem em { data, width, height } em RGBA, sem depender da tela.

const T = 128; // lado do bloco guardado para desfazer

// Textos, formas e imagens são desenhados por quem tem a tela: { bounds(op), stamp(op, área) }.
let painter = null;
export const setPainter = (p) => (painter = p);
const OBJECTS = ['text', 'shape', 'image'];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/* ---------- seleções ---------- */
// Uma seleção é { x, y, w, h, runs }: trechos horizontais [linha, início, fim), relativos à caixa.

const masks = new WeakMap();

/** Máscara da caixa da seleção, com 1 no que está dentro. */
export function maskOf(sel) {
  let mask = masks.get(sel);
  if (!mask) {
    mask = new Uint8Array(sel.w * sel.h);
    for (let i = 0; i < sel.runs.length; i += 3) mask.fill(1, sel.runs[i] * sel.w + sel.runs[i + 1], sel.runs[i] * sel.w + sel.runs[i + 2]);
    masks.set(sel, mask);
  }
  return mask;
}

/** Cria a seleção a partir de uma máscara do tamanho da imagem. Vazia vira null. */
export function selectionFrom(mask, width, height) {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  const runs = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      const from = x;
      while (x < width && mask[y * width + x]) x++;
      runs.push(y, from, x);
      if (from < x0) x0 = from;
      if (x - 1 > x1) x1 = x - 1;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  if (x1 < 0) return null;
  for (let i = 0; i < runs.length; i += 3) {
    runs[i] -= y0;
    runs[i + 1] -= x0;
    runs[i + 2] -= x0;
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, runs: Int32Array.from(runs) };
}

export function fullMask(sel, width, height) {
  const out = new Uint8Array(width * height);
  if (sel) for (let i = 0; i < sel.runs.length; i += 3) out.fill(1, (sel.y + sel.runs[i]) * width + sel.x + sel.runs[i + 1], (sel.y + sel.runs[i]) * width + sel.x + sel.runs[i + 2]);
  return out;
}

/** Junta a forma nova com a seleção que já existe. Modos: new, add, sub, and. */
export function combine(old, mask, mode, width, height) {
  if (mode !== 'new') {
    const base = fullMask(old, width, height);
    for (let i = 0; i < mask.length; i++) mask[i] = mode === 'add' ? base[i] | mask[i] : mode === 'sub' ? base[i] & (mask[i] ^ 1) : base[i] & mask[i];
  }
  return selectionFrom(mask, width, height);
}

export function invert(sel, width, height) {
  const mask = fullMask(sel, width, height);
  for (let i = 0; i < mask.length; i++) mask[i] ^= 1;
  return selectionFrom(mask, width, height);
}

/** Aumenta (by > 0) ou diminui a seleção, em pixels. */
export function growSelection(sel, by, width, height) {
  let mask = fullMask(sel, width, height);
  const want = by > 0 ? 1 : 0;
  for (let n = Math.abs(by); n; n--) {
    const next = mask.slice();
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (mask[i] === want) continue;
        if ((x && mask[i - 1] === want) || (x < width - 1 && mask[i + 1] === want) || (y && mask[i - width] === want) || (y < height - 1 && mask[i + width] === want)) next[i] = want;
      }
    }
    mask = next;
  }
  return selectionFrom(mask, width, height);
}

export function shapeMask(kind, points, width, height) {
  const mask = new Uint8Array(width * height);
  if (kind === 'lasso') {
    for (let y = clamp(Math.floor(Math.min(...points.map((p) => p[1]))), 0, height); y < height; y++) {
      const cuts = [];
      const cy = y + 0.5;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [ax, ay] = points[j];
        const [bx, by] = points[i];
        if (ay > cy !== by > cy) cuts.push(ax + ((cy - ay) * (bx - ax)) / (by - ay));
      }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const from = clamp(Math.round(cuts[i]), 0, width);
        const to = clamp(Math.round(cuts[i + 1]), 0, width);
        if (to > from) mask.fill(1, y * width + from, y * width + to);
      }
    }
    return mask;
  }
  const [[ax, ay], [bx, by]] = points;
  const x0 = clamp(Math.round(Math.min(ax, bx)), 0, width);
  const x1 = clamp(Math.round(Math.max(ax, bx)), 0, width);
  const y0 = clamp(Math.round(Math.min(ay, by)), 0, height);
  const y1 = clamp(Math.round(Math.max(ay, by)), 0, height);
  const [cx, cy, rx, ry] = [(ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2];
  for (let y = y0; y < y1; y++) {
    let [from, to] = [x0, x1];
    if (kind === 'ellipse') {
      const k = 1 - ((y + 0.5 - cy) / ry) ** 2;
      if (k <= 0) continue;
      const half = rx * Math.sqrt(k);
      from = clamp(Math.round(cx - half), 0, width);
      to = clamp(Math.round(cx + half), 0, width);
    }
    if (to > from) mask.fill(1, y * width + from, y * width + to);
  }
  return mask;
}

/** Área de cor parecida com a do ponto; ligada a ele, ou em toda a arte. */
export function wandMask({ data, width, height }, px, py, tolerance, contiguous = true) {
  const mask = new Uint8Array(width * height);
  const at = (py * width + px) * 4;
  const a0 = data[at + 3];
  const [r0, g0, b0] = [data[at], data[at + 1], data[at + 2]];
  const like = (p) => {
    const i = p * 4;
    const a = data[i + 3];
    if (Math.abs(a - a0) > tolerance) return false;
    if (a0 < 8 && a < 8) return true; // cor de pixel transparente não conta
    return Math.abs(data[i] - r0) <= tolerance && Math.abs(data[i + 1] - g0) <= tolerance && Math.abs(data[i + 2] - b0) <= tolerance;
  };
  if (!contiguous) {
    for (let p = 0; p < mask.length; p++) if (like(p)) mask[p] = 1;
    return mask;
  }
  const stack = [py * width + px];
  while (stack.length) {
    const p = stack.pop();
    if (mask[p] || !like(p)) continue;
    const row = p - (p % width);
    let from = p;
    while (from > row && !mask[from - 1] && like(from - 1)) from--;
    let to = p + 1;
    while (to < row + width && !mask[to] && like(to)) to++;
    mask.fill(1, from, to);
    for (const next of [from - width, from + width]) {
      if (next < 0 || next >= mask.length) continue;
      let open = false;
      for (let q = next, end = next + to - from; q < end; q++) {
        const ok = !mask[q] && like(q);
        if (ok && !open) stack.push(q);
        open = ok;
      }
    }
  }
  return mask;
}

/** Linhas da borda da seleção, [x0, y0, x1, y1, …] em pixels da arte, já emendadas. */
export function outlineOf(sel) {
  const { w, h } = sel;
  const mask = maskOf(sel);
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : mask[y * w + x]);
  const lines = [];
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x < w; x++) {
      if (at(x, y) === at(x, y - 1)) continue;
      const from = x;
      while (x < w && at(x, y) !== at(x, y - 1)) x++;
      lines.push(sel.x + from, sel.y + y, sel.x + x, sel.y + y);
    }
  }
  for (let x = 0; x <= w; x++) {
    for (let y = 0; y < h; y++) {
      if (at(x, y) === at(x - 1, y)) continue;
      const from = y;
      while (y < h && at(x, y) !== at(x - 1, y)) y++;
      lines.push(sel.x + x, sel.y + from, sel.x + x, sel.y + y);
    }
  }
  return lines;
}

/* ---------- desfoque ---------- */

/** Três médias seguidas em uma direção, que se aproximam do desfoque gaussiano. */
function boxPasses(buf, count, length, step, stride, radius) {
  const line = new Float32Array(length);
  const n = 2 * radius + 1;
  for (let k = 0; k < count; k++) {
    for (let c = 0; c < 4; c++) {
      const base = k * stride + c;
      for (let pass = 0; pass < 3; pass++) {
        let sum = 0;
        for (let i = 0; i < length; i++) line[i] = buf[base + i * step];
        for (let i = 0; i <= radius && i < length; i++) sum += line[i];
        for (let i = 0; i < length; i++) {
          buf[base + i * step] = sum / n;
          if (i + radius + 1 < length) sum += line[i + radius + 1];
          if (i - radius >= 0) sum -= line[i - radius];
        }
      }
    }
  }
}

/* ---------- um retoque em andamento ---------- */

class Stroke {
  constructor(img, op) {
    this.img = img;
    this.op = op;
    this.cols = Math.ceil(img.width / T);
    this.before = new Map(); // bloco -> pixels de antes
    this.cover = new Map(); // bloco -> quanto o traço já cobriu
    this.targets = new Map();
    this.sel = op.sel ?? null;
    this.mask = this.sel && maskOf(this.sel);
    this.last = null;
    this.dirty = null;
    this.color = op.color && [1, 3, 5].map((i) => parseInt(op.color.slice(i, i + 2), 16));
  }

  mark(x0, y0, x1, y1) {
    const d = (this.dirty ??= [Infinity, Infinity, -Infinity, -Infinity]);
    d[0] = Math.min(d[0], x0);
    d[1] = Math.min(d[1], y0);
    d[2] = Math.max(d[2], x1);
    d[3] = Math.max(d[3], y1);
  }

  /** Devolve a área alterada desde a última chamada. */
  take() {
    const { dirty } = this;
    this.dirty = null;
    return dirty && { x: dirty[0], y: dirty[1], w: dirty[2] - dirty[0], h: dirty[3] - dirty[1] };
  }

  /** Guarda o bloco antes da primeira mudança nele. */
  keep(tx, ty) {
    const key = ty * this.cols + tx;
    let tile = this.before.get(key);
    if (tile) return tile;
    const { data, width, height } = this.img;
    tile = new Uint8ClampedArray(T * T * 4);
    const w = Math.min(T, width - tx * T);
    for (let y = 0; y < T && ty * T + y < height; y++) {
      const from = ((ty * T + y) * width + tx * T) * 4;
      tile.set(data.subarray(from, from + w * 4), y * T * 4);
    }
    this.before.set(key, tile);
    return tile;
  }

  /** Copia uma área como era antes do retoque, com a cor multiplicada pela opacidade. */
  region(x0, y0, w, h) {
    const { data, width, height } = this.img;
    const out = new Float32Array(w * h * 4);
    for (let y = Math.max(0, -y0); y < h && y0 + y < height; y++) {
      const iy = y0 + y;
      for (let x = Math.max(0, -x0); x < w && x0 + x < width; ) {
        const ix = x0 + x;
        const tile = this.before.get(Math.floor(iy / T) * this.cols + Math.floor(ix / T));
        const src = tile ?? data;
        let s = tile ? ((iy % T) * T + (ix % T)) * 4 : (iy * width + ix) * 4;
        const n = Math.min(T - (ix % T), w - x, width - ix);
        for (let i = 0, o = (y * w + x) * 4; i < n; i++, s += 4, o += 4) {
          const a = src[s + 3] / 255;
          out[o] = src[s] * a;
          out[o + 1] = src[s + 1] * a;
          out[o + 2] = src[s + 2] * a;
          out[o + 3] = src[s + 3];
        }
        x += n;
      }
    }
    return out;
  }

  /** Área desfocada (cor multiplicada), a partir de como era antes do retoque. */
  blurred(x0, y0, w, h, radius) {
    const box = Math.max(1, Math.round(radius / 1.7));
    const pad = box * 3;
    const [W, H] = [w + 2 * pad, h + 2 * pad];
    const buf = this.region(x0 - pad, y0 - pad, W, H);
    boxPasses(buf, H, W, 4, W * 4, box);
    boxPasses(buf, W, H, W * 4, 4, box);
    const out = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) out.set(buf.subarray(((y + pad) * W + pad) * 4, ((y + pad) * W + pad + w) * 4), y * w * 4);
    return out;
  }

  inside(x, y) {
    const { sel } = this;
    if (!sel) return true;
    const [sx, sy] = [x - sel.x, y - sel.y];
    return sx >= 0 && sy >= 0 && sx < sel.w && sy < sel.h && this.mask[sy * sel.w + sx] === 1;
  }

  /** Texto, forma ou imagem: troca o pedaço da arte onde o objeto cai. */
  object() {
    const { data, width, height } = this.img;
    const b = painter.bounds(this.op);
    const [x0, y0] = [clamp(b.x, 0, width), clamp(b.y, 0, height)];
    const [x1, y1] = [clamp(b.x + b.w, 0, width), clamp(b.y + b.h, 0, height)];
    const [w, h] = [x1 - x0, y1 - y0];
    if (w <= 0 || h <= 0) return;
    for (let ty = Math.floor(y0 / T); ty * T < y1; ty++) for (let tx = Math.floor(x0 / T); tx * T < x1; tx++) this.keep(tx, ty);
    const part = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) part.set(data.subarray(((y0 + y) * width + x0) * 4, ((y0 + y) * width + x1) * 4), y * w * 4);
    const done = painter.stamp(this.op, { data: part, x: x0, y: y0, w, h });
    for (let y = 0; y < h; y++) data.set(done.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * width + x0) * 4);
    this.mark(x0, y0, x1, y1);
  }

  /** Continua o traço até (x, y). A pressão da caneta muda o tamanho. */
  add(x, y, pressure = 1) {
    const { op } = this;
    const size = op.size * pressure;
    if (!this.last) {
      this.last = { x, y, size };
      this.dab(x, y, size / 2);
      return;
    }
    const from = this.last;
    const length = Math.hypot(x - from.x, y - from.y);
    const gap = Math.max(1, Math.min(size, from.size) * (op.t === 'smudge' ? 0.06 : 0.1));
    let at = gap;
    for (; at <= length; at += gap) {
      const k = at / length;
      this.dab(from.x + (x - from.x) * k, from.y + (y - from.y) * k, (from.size + (size - from.size) * k) / 2);
    }
    // O que sobra do passo fica para o próximo trecho.
    const k = length ? (at - gap) / length : 0;
    this.last = { x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k, size: from.size + (size - from.size) * k };
  }

  /** Quanto o pincel cobre a uma distância do centro. */
  profile(d, r) {
    const edge = Math.min(1, r + 0.5 - d);
    if (edge <= 0) return 0;
    const core = r * (this.op.hard ?? 1);
    if (d <= core || r - core < 0.5) return edge;
    const k = (d - core) / (r - core);
    return Math.min(edge, k >= 1 ? 0 : (1 + Math.cos(Math.PI * k)) / 2);
  }

  dab(cx, cy, r) {
    const { width, height } = this.img;
    const x0 = Math.max(0, Math.floor(cx - r - 0.5));
    const y0 = Math.max(0, Math.floor(cy - r - 0.5));
    const x1 = Math.min(width, Math.ceil(cx + r + 0.5));
    const y1 = Math.min(height, Math.ceil(cy + r + 0.5));
    if (this.op.t === 'smudge') return this.smudge(cx, cy, r, x0, y0, x1, y1);
    if (x1 <= x0 || y1 <= y0) return;
    const heal = this.op.t === 'heal';
    for (let ty = Math.floor(y0 / T); ty * T < y1; ty++) {
      for (let tx = Math.floor(x0 / T); tx * T < x1; tx++) {
        const key = ty * this.cols + tx;
        let cover = this.cover.get(key);
        if (!cover) this.cover.set(key, (cover = new Uint8Array(T * T)));
        const tile = heal ? null : this.keep(tx, ty);
        for (let y = Math.max(y0, ty * T); y < Math.min(y1, ty * T + T); y++) {
          for (let x = Math.max(x0, tx * T); x < Math.min(x1, tx * T + T); x++) {
            const v = Math.round(255 * this.profile(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), r));
            const p = (y - ty * T) * T + x - tx * T;
            if (v <= cover[p] || !this.inside(x, y)) continue;
            cover[p] = v;
            if (!heal) this.paint(x, y, tile, p * 4, (v / 255) * (this.op.opacity ?? 1), key, tx, ty);
          }
        }
      }
    }
    if (!heal) this.mark(x0, y0, x1, y1);
  }

  /** Recalcula um pixel a partir de como ele era, com cobertura c. */
  paint(x, y, was, w, c, key, tx, ty) {
    const { data, width } = this.img;
    const o = (y * width + x) * 4;
    const { op } = this;
    if (op.t === 'eraser') {
      data[o + 3] = was[w + 3] * (1 - c);
      return;
    }
    if (op.t === 'brush' || op.t === 'clone') {
      let src = this.color;
      let s = 0;
      if (op.t === 'clone') {
        const [sx, sy] = [x + op.dx, y + op.dy];
        if (sx < 0 || sy < 0 || sx >= width || sy >= this.img.height) return;
        const tile = this.before.get(Math.floor(sy / T) * this.cols + Math.floor(sx / T));
        src = tile ?? data;
        s = tile ? ((sy % T) * T + (sx % T)) * 4 : (sy * width + sx) * 4;
        c *= src[s + 3] / 255;
      }
      const under = (was[w + 3] / 255) * (1 - c);
      const a = c + under;
      if (!a) return;
      for (let k = 0; k < 3; k++) data[o + k] = (src[s + k] * c + was[w + k] * under) / a;
      data[o + 3] = a * 255;
      return;
    }
    if (op.t === 'blur' || op.t === 'sharpen') {
      let soft = this.targets.get(key);
      if (!soft) this.targets.set(key, (soft = this.blurred(tx * T, ty * T, T, T, op.radius)));
      this.mixSoft(data, o, was, w, soft, w, c);
      return;
    }
    // Clarear, escurecer e esponja: mudam a cor sem mexer na opacidade.
    const light = (0.299 * was[w] + 0.587 * was[w + 1] + 0.114 * was[w + 2]) / 255;
    if (op.t === 'sat' || op.t === 'desat') {
      const k = op.t === 'sat' ? 1 + c : 1 - c;
      for (let i = 0; i < 3; i++) data[o + i] = light * 255 + (was[w + i] - light * 255) * k;
      return;
    }
    const weight = op.range === 'dark' ? (1 - light) ** 2 : op.range === 'light' ? light ** 2 : 0.35 + 2.6 * light * (1 - light);
    const power = op.t === 'dodge' ? 1 / (1 + 1.5 * c * weight) : 1 + 1.5 * c * weight;
    for (let i = 0; i < 3; i++) data[o + i] = 255 * (was[w + i] / 255) ** power;
  }

  /** Leva o pixel em direção ao desfocado, ou para longe dele na nitidez. */
  mixSoft(data, o, was, w, soft, s, c) {
    const { op } = this;
    const a = was[w + 3];
    const sa = soft[s + 3];
    if (op.t === 'sharpen' || op.keep) {
      if (!a || sa < 1) return;
      const k = op.t === 'sharpen' ? -1.2 * c : c;
      for (let i = 0; i < 3; i++) data[o + i] = was[w + i] + ((soft[s + i] * 255) / sa - was[w + i]) * k;
      return;
    }
    const out = a + (sa - a) * c;
    if (out > 0.5) for (let i = 0; i < 3; i++) data[o + i] = ((was[w + i] * a * (1 - c)) / 255 + soft[s + i] * c) / (out / 255);
    data[o + 3] = out;
  }

  /** Borrar: carrega a tinta de baixo do pincel e a arrasta. */
  smudge(cx, cy, r, x0, y0, x1, y1) {
    const { data, width } = this.img;
    const half = Math.ceil(this.op.size / 2) + 1;
    const side = 2 * half + 1;
    const [ox, oy] = [Math.round(cx) - half, Math.round(cy) - half];
    const first = !this.hand;
    if (first) this.hand = new Float32Array(side * side * 4);
    const { hand } = this;
    const strength = this.op.opacity ?? 0.5;
    if (first) {
      // A mão começa com o que está embaixo dela, inteira.
      hand.set(this.region(ox, oy, side, side));
      return;
    }
    if (x1 <= x0 || y1 <= y0) return;
    for (let ty = Math.floor(y0 / T); ty * T < y1; ty++) for (let tx = Math.floor(x0 / T); tx * T < x1; tx++) this.keep(tx, ty);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const h = ((y - oy) * side + x - ox) * 4;
        const k = this.inside(x, y) ? strength * this.profile(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), r) : 0;
        const o = (y * width + x) * 4;
        const a = data[o + 3] / 255;
        const alpha = data[o + 3] * (1 - k) + hand[h + 3] * k;
        for (let i = 0; i < 3; i++) {
          const v = data[o + i] * a * (1 - k) + hand[h + i] * k;
          hand[h + i] = v;
          if (k && alpha > 0.5 && !(this.op.keep && !a)) data[o + i] = (v * 255) / alpha;
        }
        hand[h + 3] = alpha;
        if (k && !this.op.keep) data[o + 3] = alpha;
      }
    }
    this.mark(x0, y0, x1, y1);
  }

  end() {
    const { op } = this;
    if (op.t === 'heal') this.heal();
    else if (op.t === 'fill' || op.t === 'clear') this.wash();
    else if (op.t === 'crop') this.crop();
    else if (OBJECTS.includes(op.t)) this.object();
    else if (op.t === 'gauss' || op.t === 'motion' || op.t === 'zoom') this.filter();
    this.targets.clear();
    this.cover.clear();
    this.hand = null;
  }

  /** Percorre os pixels da seleção, ou da arte toda, por bloco. */
  each(use) {
    const { width, height } = this.img;
    const box = this.sel ?? { x: 0, y: 0, w: width, h: height };
    for (let ty = Math.floor(box.y / T); ty * T < box.y + box.h; ty++) {
      for (let tx = Math.floor(box.x / T); tx * T < box.x + box.w; tx++) {
        const tile = this.keep(tx, ty);
        for (let y = Math.max(box.y, ty * T); y < Math.min(box.y + box.h, ty * T + T); y++) {
          for (let x = Math.max(box.x, tx * T); x < Math.min(box.x + box.w, tx * T + T); x++) {
            if (this.inside(x, y)) use(x, y, tile, ((y - ty * T) * T + x - tx * T) * 4);
          }
        }
      }
    }
    this.mark(box.x, box.y, box.x + box.w, box.y + box.h);
  }

  wash() {
    const { data, width } = this.img;
    const c = this.op.opacity ?? 1;
    this.each((x, y, was, w) => {
      const o = (y * width + x) * 4;
      if (this.op.t === 'clear') {
        data[o + 3] = 0;
        return;
      }
      const under = (was[w + 3] / 255) * (1 - c);
      const a = c + under;
      for (let k = 0; k < 3; k++) data[o + k] = (this.color[k] * c + was[w + k] * under) / a;
      data[o + 3] = a * 255;
    });
  }

  crop() {
    const { data, width, height } = this.img;
    const { x, y, w, h } = this.op;
    for (let ty = 0; ty * T < height; ty++) {
      for (let tx = 0; tx * T < width; tx++) {
        const inX = tx * T >= x && Math.min(width, tx * T + T) <= x + w;
        const inY = ty * T >= y && Math.min(height, ty * T + T) <= y + h;
        if (!inX || !inY) this.keep(tx, ty);
      }
    }
    for (let py = 0; py < height; py++) {
      const row = py >= y && py < y + h;
      for (let px = 0; px < width; px++) if (!row || px < x || px >= x + w) data[(py * width + px) * 4 + 3] = 0;
    }
    this.mark(0, 0, width, height);
  }

  /** Desfoque da seleção ou da arte toda: gaussiano, de movimento ou de zoom. */
  filter() {
    const { op, img } = this;
    const { data, width, height } = img;
    const box = this.sel ?? { x: 0, y: 0, w: width, h: height };
    const B = T * 4;
    let whole = null; // o zoom puxa cor de longe, então lê uma cópia da arte
    if (op.t === 'zoom') whole = data.slice();
    for (let by = Math.floor(box.y / B) * B; by < box.y + box.h; by += B) {
      for (let bx = Math.floor(box.x / B) * B; bx < box.x + box.w; bx += B) {
        const w = Math.min(B, width - bx);
        const h = Math.min(B, height - by);
        const soft = op.t === 'gauss' ? this.blurred(bx, by, w, h, op.radius) : op.t === 'motion' ? this.dragged(bx, by, w, h) : this.zoomed(whole, bx, by, w, h, box);
        for (let ty = by / T; ty * T < by + h; ty++) {
          for (let tx = bx / T; tx * T < bx + w; tx++) {
            if (tx * T + T <= box.x || tx * T >= box.x + box.w || ty * T + T <= box.y || ty * T >= box.y + box.h) continue;
            // Os vizinhos ainda leem estes pixels pelo que foi guardado aqui.
            const tile = this.keep(tx, ty);
            for (let y = ty * T; y < Math.min(by + h, ty * T + T); y++) {
              for (let x = tx * T; x < Math.min(bx + w, tx * T + T); x++) {
                if (this.inside(x, y)) this.mixSoft(data, (y * width + x) * 4, tile, ((y - ty * T) * T + x - tx * T) * 4, soft, ((y - by) * w + x - bx) * 4, 1);
              }
            }
          }
        }
      }
    }
    this.mark(box.x, box.y, box.x + box.w, box.y + box.h);
  }

  dragged(x0, y0, w, h) {
    const { radius, angle = 0 } = this.op;
    const n = clamp(Math.round(radius), 2, 32);
    const pad = Math.ceil(radius / 2) + 1;
    const W = w + 2 * pad;
    const buf = this.region(x0 - pad, y0 - pad, W, h + 2 * pad);
    const steps = [];
    for (let i = 0; i < n; i++) {
      const k = (i / (n - 1) - 0.5) * radius;
      steps.push((Math.round(-Math.sin((angle * Math.PI) / 180) * k) * W + Math.round(Math.cos((angle * Math.PI) / 180) * k)) * 4);
    }
    const out = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = ((y + pad) * W + x + pad) * 4;
        const o = (y * w + x) * 4;
        for (const d of steps) for (let c = 0; c < 4; c++) out[o + c] += buf[s + d + c];
        for (let c = 0; c < 4; c++) out[o + c] /= n;
      }
    }
    return out;
  }

  zoomed(whole, x0, y0, w, h, box) {
    const { width, height } = this.img;
    const n = 20;
    const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
    const out = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        for (let i = 0; i < n; i++) {
          const k = 1 - (i / (n - 1)) * (this.op.radius / 100);
          const sx = clamp(Math.round(cx + (x0 + x - cx) * k), 0, width - 1);
          const sy = clamp(Math.round(cy + (y0 + y - cy) * k), 0, height - 1);
          const s = (sy * width + sx) * 4;
          const a = whole[s + 3] / 255 / n;
          for (let c = 0; c < 3; c++) out[o + c] += whole[s + c] * a;
          out[o + 3] += a * 255;
        }
      }
    }
    return out;
  }

  /**
   * Recuperação: cobre a marca com a textura de um trecho vizinho e acerta o tom
   * para emendar com a borda, sem precisar escolher a origem.
   */
  heal() {
    const { data, width, height } = this.img;
    let [x0, y0, x1, y1] = [width, height, -1, -1];
    for (const [key, cover] of this.cover) {
      const [bx, by] = [(key % this.cols) * T, Math.floor(key / this.cols) * T];
      for (let p = 0; p < cover.length; p++) {
        if (!cover[p]) continue;
        const [x, y] = [bx + (p % T), by + Math.floor(p / T)];
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
    if (x1 < 0) return;
    const R = 4; // largura da borda usada como referência
    const [bx, by] = [Math.max(0, x0 - R), Math.max(0, y0 - R)];
    const w = Math.min(width, x1 + 1 + R) - bx;
    const h = Math.min(height, y1 + 1 + R) - by;
    const hit = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [ix, iy] = [bx + x, by + y];
        const cover = this.cover.get(Math.floor(iy / T) * this.cols + Math.floor(ix / T));
        if (cover) hit[y * w + x] = cover[(iy % T) * T + (ix % T)];
      }
    }
    const covered = (x, y) => x >= bx && y >= by && x < bx + w && y < by + h && hit[(y - by) * w + x - bx] > 0;
    // Borda: pixels de fora do traço, visíveis e encostados nele.
    const ring = [];
    const inner = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (hit[p]) {
          inner.push(p);
          continue;
        }
        if (data[((by + y) * width + bx + x) * 4 + 3] < 128) continue;
        near: for (let dy = -R; dy <= R; dy += 2) {
          for (let dx = -R; dx <= R; dx += 2) {
            if (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h && hit[(y + dy) * w + x + dx]) {
              ring.push(p);
              break near;
            }
          }
        }
      }
    }
    if (!ring.length) return;
    const some = (list, n) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / n)) === 0);
    const [ringTest, innerTest] = [some(ring, 300), some(inner, 300)];
    let best = null;
    for (const far of [1.15, 1.6, 2.3, 3.4, 5]) {
      for (let i = 0; i < 16; i++) {
        const dx = Math.round(Math.cos((i * Math.PI) / 8) * far * this.op.size);
        const dy = Math.round(Math.sin((i * Math.PI) / 8) * far * this.op.size);
        const free = (p) => {
          const [x, y] = [bx + (p % w) + dx, by + Math.floor(p / w) + dy];
          return x >= 0 && y >= 0 && x < width && y < height && !covered(x, y) && data[(y * width + x) * 4 + 3] >= 128;
        };
        if (!innerTest.every(free) || !ringTest.every(free)) continue;
        const [sum, square] = [[0, 0, 0], [0, 0, 0]];
        for (const p of ringTest) {
          const o = ((by + Math.floor(p / w)) * width + bx + (p % w)) * 4;
          const s = o + (dy * width + dx) * 4;
          for (let c = 0; c < 3; c++) {
            const d = data[o + c] - data[s + c];
            sum[c] += d;
            square[c] += d * d;
          }
        }
        let score = 0;
        for (let c = 0; c < 3; c++) {
          const mean = sum[c] / ringTest.length;
          score += square[c] / ringTest.length - 0.75 * mean * mean; // tom diferente se corrige; desenho diferente, não
        }
        score *= 1 + far * 0.03;
        if (!best || score < best.score) best = { score, shift: (dy * width + dx) * 4 };
      }
    }
    // Diferença de tom na borda, espalhada para dentro do traço em uma grade pequena.
    const f = Math.max(1, Math.ceil(Math.max(w, h) / 90));
    const [gw, gh] = [Math.ceil(w / f), Math.ceil(h / f)];
    const known = new Float32Array(gw * gh);
    const tone = new Float32Array(gw * gh * 3);
    const mean = [0, 0, 0];
    for (const p of ring) {
      const o = ((by + Math.floor(p / w)) * width + bx + (p % w)) * 4;
      const g = Math.floor(Math.floor(p / w) / f) * gw + Math.floor((p % w) / f);
      known[g]++;
      for (let c = 0; c < 3; c++) {
        const d = data[o + c] - (best ? data[o + best.shift + c] : 0);
        tone[g * 3 + c] += d;
        mean[c] += d / ring.length;
      }
    }
    for (let g = 0; g < known.length; g++) for (let c = 0; c < 3; c++) tone[g * 3 + c] = known[g] ? tone[g * 3 + c] / known[g] : mean[c];
    for (let pass = 0; pass < 260; pass++) {
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          const g = y * gw + x;
          if (known[g]) continue;
          const [l, r, u, d] = [x ? g - 1 : g, x < gw - 1 ? g + 1 : g, y ? g - gw : g, y < gh - 1 ? g + gw : g];
          for (let c = 0; c < 3; c++) tone[g * 3 + c] += 1.7 * ((tone[l * 3 + c] + tone[r * 3 + c] + tone[u * 3 + c] + tone[d * 3 + c]) / 4 - tone[g * 3 + c]);
        }
      }
    }
    // Lê a textura antes de escrever, para o traço não copiar a si mesmo.
    const fresh = new Float32Array(inner.length * 3);
    inner.forEach((p, i) => {
      const [x, y] = [p % w, Math.floor(p / w)];
      const o = ((by + y) * width + bx + x) * 4;
      const gx = clamp((x + 0.5) / f - 0.5, 0, gw - 1);
      const gy = clamp((y + 0.5) / f - 0.5, 0, gh - 1);
      const [ax, ay] = [Math.floor(gx), Math.floor(gy)];
      const [cx, cy] = [Math.min(gw - 1, ax + 1), Math.min(gh - 1, ay + 1)];
      const [kx, ky] = [gx - ax, gy - ay];
      for (let c = 0; c < 3; c++) {
        const t =
          (tone[(ay * gw + ax) * 3 + c] * (1 - kx) + tone[(ay * gw + cx) * 3 + c] * kx) * (1 - ky) +
          (tone[(cy * gw + ax) * 3 + c] * (1 - kx) + tone[(cy * gw + cx) * 3 + c] * kx) * ky;
        fresh[i * 3 + c] = clamp((best ? data[o + best.shift + c] : 0) + t, 0, 255);
      }
    });
    inner.forEach((p, i) => {
      const [x, y] = [bx + (p % w), by + Math.floor(p / w)];
      this.keep(Math.floor(x / T), Math.floor(y / T));
      const o = (y * width + x) * 4;
      const c = hit[p] / 255;
      const a = data[o + 3] / 255;
      const out = c + a * (1 - c);
      for (let k = 0; k < 3; k++) data[o + k] = (fresh[i * 3 + k] * c + data[o + k] * a * (1 - c)) / out;
      data[o + 3] = out * 255;
    });
    this.mark(bx, by, bx + w, by + h);
  }
}

/** O mesmo retoque, com tudo deslocado. Serve para quando a tela da arte cresce. */
export function shifted(op, dx, dy) {
  const next = { ...op };
  if (op.pts) next.pts = op.pts.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v));
  if (op.sel) next.sel = { ...op.sel, x: op.sel.x + dx, y: op.sel.y + dy };
  if ('x' in op) Object.assign(next, { x: op.x + dx, y: op.y + dy });
  return next;
}

export const start = (img, op) => new Stroke(img, op);

/** Aplica um retoque inteiro. Devolve o que é preciso para desfazer. */
export function applyOp(img, op) {
  const stroke = new Stroke(img, op);
  if (op.pts) for (let i = 0; i < op.pts.length; i += 3) stroke.add(op.pts[i], op.pts[i + 1], op.pts[i + 2]);
  stroke.end();
  return stroke.before;
}

/** Devolve os pixels de antes de um retoque. */
export function restore({ data, width, height }, before) {
  const cols = Math.ceil(width / T);
  for (const [key, tile] of before) {
    const [x, y] = [(key % cols) * T, Math.floor(key / cols) * T];
    const w = Math.min(T, width - x);
    for (let r = 0; r < T && y + r < height; r++) data.set(tile.subarray(r * T * 4, (r * T + w) * 4), ((y + r) * width + x) * 4);
  }
}

/** Memória gasta para desfazer, em bytes. */
export const weight = (before) => before.size * T * T * 4;
