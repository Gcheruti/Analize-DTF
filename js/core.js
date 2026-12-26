// Funções puras do editor: medidas, encaixe, remoção de fundo e PNG.
// Não usam a página, então rodam no navegador, em um worker ou no Node.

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
 * Encaixe em rolo ("skyline"): cada peça vai para a posição que termina mais
 * perto do início do rolo. `items` = [{ id, w, h }] em cm.
 * Devolve posições por id e os ids que não cabem na largura.
 */
export function pack(items, sheetW, gap, allowRotate = true) {
  const usable = sheetW - gap; // cada peça leva um espaço à direita e embaixo
  let sky = [{ x: 0, y: 0, w: usable }];
  const placed = new Map();
  const tooBig = [];
  const order = [...items].sort(
    (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
  );

  for (const it of order) {
    let best = null;
    for (const rot of allowRotate ? [0, 90] : [0]) {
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
    sky = raise(sky, best);
  }
  return { placed, tooBig };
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

/** Deixa cada pixel totalmente visível ou totalmente transparente. */
export function hardenEdges({ data }) {
  for (let i = 3; i < data.length; i += 4) data[i] = data[i] < 128 ? 0 : 255;
}

/** Área visível da arte e a parte dela que é semitransparente (0 a 1). */
export function inspectAlpha({ data, width, height }) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let visible = 0;
  let semi = 0;
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const a = data[i];
      if (!a) continue;
      visible++;
      if (a < 250) semi++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!visible) return { box: null, semi: 0 };
  return { box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, semi: semi / visible };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function chunk(type, body) {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  let c = 0xffffffff;
  for (let i = 4; i < out.length - 4; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
  view.setUint32(out.length - 4, ~c >>> 0);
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
