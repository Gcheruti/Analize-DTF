// Objetos da arte: textos, formas e imagens colocadas. Ficam editáveis para sempre,
// porque a arte guarda a descrição (`op`) e só desenha os pixels quando precisa.
//
// Todo objeto tem x, y (âncora, em pixels da arte), rot, opacity, blend, warp e efeitos.
// No texto, a âncora é o começo da primeira linha (ou o meio, ou o fim, conforme o alinhamento).
// Nas formas e imagens, é o centro.

import { cssFont } from './fonts.js';
import { boxOfNodes, mapNode, segments } from './pen.js';
import { STYLES, warper, warpPixels, warpedBox } from './warp.js';

export { STYLES };
export const TYPES = { text: 'Texto', shape: 'Forma', image: 'Imagem' };
export const isObject = (op) => op.t in TYPES;
export const SHAPES = {
  rect: 'Retângulo', ellipse: 'Elipse', triangle: 'Triângulo', polygon: 'Polígono', star: 'Estrela', burst: 'Explosão', heart: 'Coração',
  line: 'Linha', arrow: 'Seta', balloon: 'Balão', shield: 'Escudo', ribbon: 'Faixa', drop: 'Gota', ring: 'Anel',
};
/** Os modos de mesclagem que o PhotoCraft e o navegador têm em comum. */
export const BLENDS = {
  normal: 'Normal', multiply: 'Multiplicação', screen: 'Divisão', overlay: 'Sobrepor', darken: 'Escurecer', lighten: 'Clarear',
  'color-dodge': 'Subexposição de cores', 'color-burn': 'Superexposição de cores', 'hard-light': 'Luz direta', 'soft-light': 'Luz indireta',
  difference: 'Diferença', exclusion: 'Exclusão', hue: 'Matiz', saturation: 'Saturação', color: 'Cor', luminosity: 'Luminosidade',
};
const LOOK = {
  rot: 0, opacity: 1, blend: 'normal', clip: false, flipX: false, flipY: false,
  warp: { style: 'none', bend: 50, h: 0, v: 0 },
  fill: 'solid', color: '#000000', color2: '#ffffff', fillAngle: 90,
  line: 0, lineColor: '#ffffff', line2: 0, lineColor2: '#000000',
  shadow: 0, shadowKind: 'flat', shadowAngle: 45, shadowColor: '#000000',
};
export const make = (given) => ({ ...LOOK, ...(given.t === 'text' && { bold: false, italic: false, caps: false, align: 'center', leading: 1.1, track: 0, stretch: 1 }), ...given });

/** Imagens colocadas: id -> { blob, canvas, cut }. */
export const media = new Map();
let cutter = null;
/** Define como tirar o fundo liso de uma imagem (recebe um canvas, devolve outro). */
export const setCutter = (f) => (cutter = f);
const picture = (op) => {
  const m = media.get(op.src);
  if (!m) return null;
  return op.cut ? (m.cut ??= cutter(m.canvas)) : m.canvas;
};

const newCanvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
};
let ruler;
const measure = () => (ruler ??= newCanvas(1, 1).getContext('2d'));

/* ---------- medidas ---------- */

const flats = new WeakMap();
/** Linhas do texto e a caixa do objeto antes da deformação, em volta da âncora. */
function flat(op) {
  let f = flats.get(op);
  if (f) return f;
  if (op.t !== 'text') f = { box: { x: -op.w / 2, y: -op.h / 2, w: op.w, h: op.h } };
  else {
    const g = measure();
    g.font = cssFont(op);
    g.textAlign = 'left';
    const gap = (op.track * op.size) / 1000;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    const lines = (op.caps ? op.text.toLocaleUpperCase('pt-BR') : op.text).split('\n').map((text, i) => {
      const letters = [...text];
      const m = g.measureText(text || ' ');
      const width = m.width + gap * Math.max(0, letters.length - 1);
      const x = op.align === 'left' ? 0 : op.align === 'right' ? -width : -width / 2;
      const y = i * op.leading * op.size;
      if (text.trim()) {
        x0 = Math.min(x0, x - m.actualBoundingBoxLeft);
        x1 = Math.max(x1, x + Math.max(width, m.actualBoundingBoxRight + gap * (letters.length - 1)));
        y0 = Math.min(y0, y - m.actualBoundingBoxAscent);
        y1 = Math.max(y1, y + m.actualBoundingBoxDescent);
      }
      // Com espaçamento, cada letra vai no lugar dela; sem, a linha sai inteira, com os encaixes da fonte.
      const spots = gap ? letters.map((c, k) => [c, x + g.measureText(letters.slice(0, k).join('')).width + gap * k]) : [[text, x]];
      return { y, spots };
    });
    if (x0 > x1) [x0, y0, x1, y1] = [0, -op.size * 0.7, 1, 0];
    f = { lines, box: { x: x0 * op.stretch, y: y0, w: Math.max(1, (x1 - x0) * op.stretch), h: Math.max(1, y1 - y0) } };
  }
  flats.set(op, f);
  return f;
}
/** Quando a fonte termina de baixar, as medidas antigas deixam de valer. */
export const forget = (op) => flats.delete(op);

const warpOf = (op) => warper(op.warp, flat(op).box);
/** Caixa do desenho em volta da âncora, já deformado, sem contorno nem sombra. */
export function boxOf(op) {
  const { box } = flat(op);
  const map = warpOf(op);
  return map ? warpedBox(map, box) : box;
}
const isPath = (op) => op.t === 'shape' && op.kind === 'path';
/** Traço aberto da caneta: a tinta é a própria linha, sem miolo. */
const isOpen = (op) => isPath(op) && !op.closed;
const half = (op) => (isOpen(op) ? op.thick / 2 : 0);
const edge = (op) => (op.t === 'image' ? 0 : op.line + op.line2 + half(op));
const cast = (op) => {
  const a = (op.shadowAngle * Math.PI) / 180;
  return [Math.cos(a) * op.shadow, Math.sin(a) * op.shadow];
};

/** Da caixa do objeto para a arte. */
export function toArt(op, x, y) {
  const a = (op.rot * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [op.x + x * c - y * s, op.y + x * s + y * c];
}
export function toLocal(op, x, y) {
  const a = (op.rot * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [(x - op.x) * c + (y - op.y) * s, -(x - op.x) * s + (y - op.y) * c];
}
/** Ponto da caixa em fração: 0,0 é o canto de cima à esquerda; 0.5,0.5 é o centro. */
export function spot(op, u, v) {
  const b = boxOf(op);
  return toArt(op, b.x + b.w * u, b.y + b.h * v);
}
/** Muda o objeto deixando parado o ponto (u, v) da caixa. */
export function pinned(op, change, u = 0.5, v = 0.5) {
  const next = { ...op, ...change };
  const [ax, ay] = spot(op, u, v);
  const [bx, by] = spot(next, u, v);
  return { ...next, x: next.x + ax - bx, y: next.y + ay - by };
}
export const contains = (op, x, y, slack = 0) => {
  const b = boxOf(op);
  const [lx, ly] = toLocal(op, x, y);
  return lx >= b.x - slack && ly >= b.y - slack && lx <= b.x + b.w + slack && ly <= b.y + b.h + slack;
};

/** Aumenta ou diminui. Com os dois fatores iguais, contorno e sombra acompanham. */
export function scaled(op, kx, ky) {
  const even = kx === ky;
  const extra = even ? { line: op.line * kx, line2: op.line2 * kx, shadow: op.shadow * kx } : {};
  if (op.t === 'text') return { ...extra, size: op.size * ky, stretch: (op.stretch * kx) / ky };
  return { ...extra, w: op.w * kx, h: op.h * ky, ...(even && op.round && { round: op.round * kx }), ...(even && op.thick && { thick: op.thick * kx }) };
}

/** Tudo o que o objeto pode pintar, em pixels inteiros da arte. */
export function bounds(op) {
  let b = boxOf(op);
  const m = edge(op) * Math.max(1, op.stretch ?? 1) * (warpOf(op) ? 1.8 : 1) + 2;
  const [sx, sy] = cast(op);
  b = { x: b.x - m + Math.min(0, sx), y: b.y - m + Math.min(0, sy), w: b.w + 2 * m + Math.abs(sx), h: b.h + 2 * m + Math.abs(sy) };
  const at = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => toArt(op, b.x + b.w * u, b.y + b.h * v));
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
  const [x, y] = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys))];
  return { x, y, w: Math.ceil(Math.max(...xs)) - x, h: Math.ceil(Math.max(...ys)) - y };
}

/** Desloca o objeto, usado quando a tela da arte cresce. */
export const moved = (op, dx, dy) => ({ ...op, x: op.x + dx, y: op.y + dy });

/* ---------- caneta ---------- */

const flips = (op) => [op.flipX ? -1 : 1, op.flipY ? -1 : 1];
/** Pontos do desenho da caneta, nas medidas da arte. */
export function nodesOf(op) {
  const [fx, fy] = flips(op);
  return op.nodes.map((n) => mapNode(n, (u, v) => toArt(op, (u - 0.5) * op.w * fx, (v - 0.5) * op.h * fy)));
}
/** O mesmo objeto com outros pontos. A caixa se ajusta ao desenho novo. */
export function withNodes(op, nodes, closed = op.closed) {
  const [fx, fy] = flips(op);
  const local = nodes.map((n) => mapNode(n, (x, y) => toLocal(op, x, y)));
  const b = boxOfNodes(local, closed);
  const [w, h] = [Math.max(1, b.w), Math.max(1, b.h)];
  const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2];
  const [x, y] = toArt(op, cx, cy);
  return { ...op, x, y, w, h, closed, nodes: local.map((n) => mapNode(n, (px, py) => [((px - cx) / w) * fx + 0.5, ((py - cy) / h) * fy + 0.5])) };
}

/* ---------- máscara: esconde partes do objeto sem apagar ---------- */
// Tudo na máscara é fração da caixa do objeto, então ela acompanha quando ele muda de lugar e tamanho.
// { strokes: [{ show, size, hard, pts: [u, v, …] }], sel, frame, invert, off }

export const hasMask = (op) => Boolean(op.mask && !op.mask.off && (op.mask.sel || op.mask.strokes.length || op.mask.invert));
export const emptyMask = () => ({ strokes: [], sel: null, frame: null, invert: false, off: false });
/** Da arte para fração da caixa. */
export function toUnit(op, x, y) {
  const b = boxOf(op);
  const [lx, ly] = toLocal(op, x, y);
  return [(lx - b.x) / b.w, (ly - b.y) / b.h];
}
/** Máscara que deixa à vista só a seleção. */
export function maskFrom(op, sel) {
  const [o, x, y] = [toUnit(op, 0, 0), toUnit(op, 1, 0), toUnit(op, 0, 1)];
  return { ...emptyMask(), sel, frame: [x[0] - o[0], x[1] - o[1], y[0] - o[0], y[1] - o[1], o[0], o[1]] };
}

const stencils = new WeakMap();
function stencil(sel) {
  let c = stencils.get(sel);
  if (!c) {
    c = newCanvas(sel.w, sel.h);
    const g = c.getContext('2d');
    g.beginPath();
    for (let i = 0; i < sel.runs.length; i += 3) g.rect(sel.runs[i + 1], sel.runs[i], sel.runs[i + 2] - sel.runs[i + 1], 1);
    g.fill();
    stencils.set(sel, c);
  }
  return c;
}

/** Apaga de `layer` o que a máscara esconde. */
function applyMask(layer, op, { x, y, k }) {
  const { mask } = op;
  const b = boxOf(op);
  const canvas = newCanvas(layer.canvas.width, layer.canvas.height);
  const g = canvas.getContext('2d');
  if (!mask.sel) g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(k, 0, 0, k, x, y);
  g.translate(op.x, op.y);
  g.rotate((op.rot * Math.PI) / 180);
  g.translate(b.x, b.y);
  if (mask.sel) {
    g.save();
    g.scale(b.w, b.h);
    g.transform(...mask.frame);
    g.drawImage(stencil(mask.sel), mask.sel.x, mask.sel.y);
    g.restore();
  }
  g.lineCap = g.lineJoin = 'round';
  for (const s of mask.strokes) {
    g.globalCompositeOperation = s.show ? 'source-over' : 'destination-out';
    const size = s.size * b.w;
    const at = (i) => [s.pts[i] * b.w, s.pts[i + 1] * b.h];
    if (s.hard >= 0.99) {
      g.lineWidth = size;
      g.beginPath();
      g.moveTo(...at(0));
      g.lineTo(at(0)[0] + 0.01, at(0)[1]);
      for (let i = 2; i < s.pts.length; i += 2) g.lineTo(...at(i));
      g.stroke();
      continue;
    }
    const dab = (px, py) => {
      const paint = g.createRadialGradient(px, py, (size / 2) * s.hard, px, py, size / 2);
      paint.addColorStop(0, '#000');
      paint.addColorStop(1, '#0000');
      g.fillStyle = paint;
      g.fillRect(px - size / 2, py - size / 2, size, size);
    };
    dab(...at(0));
    for (let i = 2; i < s.pts.length; i += 2) {
      const [[ax, ay], [bx, by]] = [at(i - 2), at(i)];
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(0.5, size / 8));
      for (let n = 1; n <= steps; n++) dab(ax + ((bx - ax) * n) / steps, ay + ((by - ay) * n) / steps);
    }
  }
  layer.save();
  layer.setTransform(1, 0, 0, 1, 0, 0);
  layer.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in';
  layer.drawImage(canvas, 0, 0);
  layer.restore();
}

/* ---------- formas ---------- */

const outlines = new WeakMap();
function pathOf(op) {
  let p = outlines.get(op);
  if (p) return p;
  p = new Path2D();
  const [w, h] = [op.w, op.h];
  const [X, Y] = [(u) => (u - 0.5) * w, (v) => (v - 0.5) * h];
  const poly = (points) => {
    // Cantos arredondados: cada vértice vira um arco entre os dois lados.
    const at = points.map(([u, v]) => [X(u), Y(v)]);
    const n = at.length;
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    p.moveTo(...mid(at[n - 1], at[0]));
    at.forEach((q, i) => (op.round ? p.arcTo(...q, ...mid(q, at[(i + 1) % n]), Math.min(op.round, reach(at[(i + n - 1) % n], q, at[(i + 1) % n]))) : p.lineTo(...q)));
    p.closePath();
  };
  const ring = (n, inner = null) => {
    const points = [];
    for (let i = 0; i < n * (inner ? 2 : 1); i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / (n * (inner ? 2 : 1));
      const r = inner && i % 2 ? inner : 1;
      points.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    // Encosta a figura nas bordas da caixa.
    const [xs, ys] = [points.map((q) => q[0]), points.map((q) => q[1])];
    const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
    const [rw, rh] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
    poly(points.map(([x, y]) => [(x - x0) / rw, (y - y0) / rh]));
  };
  const curve = (first, ...parts) => {
    p.moveTo(X(first[0]), Y(first[1]));
    for (const c of parts) {
      const q = c.map((v, i) => (i % 2 ? Y(v) : X(v)));
      if (q.length === 2) p.lineTo(...q);
      else p.bezierCurveTo(...q);
    }
    p.closePath();
  };
  const { kind } = op;
  if (kind === 'path') {
    const list = segments(op.nodes, op.closed);
    p.moveTo(X(op.nodes[0].x), Y(op.nodes[0].y));
    for (const [a, b] of list) p.bezierCurveTo(X(a.ox), Y(a.oy), X(b.ix), Y(b.iy), X(b.x), Y(b.y));
    if (op.closed) p.closePath();
  } else if (kind === 'ellipse') p.ellipse(0, 0, w / 2, h / 2, 0, 0, 2 * Math.PI);
  else if (kind === 'triangle') poly([[0.5, 0], [1, 1], [0, 1]]);
  else if (kind === 'polygon') ring(op.sides ?? 6);
  else if (kind === 'star') ring(op.sides ?? 5, op.depth ?? 0.4);
  else if (kind === 'burst') ring(op.sides ?? 16, op.depth ?? 0.75);
  else if (kind === 'heart') curve([0.5, 1], [0.2, 0.75, 0, 0.55, 0, 0.3], [0, 0.1, 0.13, 0, 0.27, 0], [0.38, 0, 0.47, 0.08, 0.5, 0.2], [0.53, 0.08, 0.62, 0, 0.73, 0], [0.87, 0, 1, 0.1, 1, 0.3], [1, 0.55, 0.8, 0.75, 0.5, 1]);
  else if (kind === 'arrow') {
    const head = Math.min(0.6, (h / w) * 0.9);
    poly([[0, 0.3], [1 - head, 0.3], [1 - head, 0], [1, 0.5], [1 - head, 1], [1 - head, 0.7], [0, 0.7]]);
  } else if (kind === 'balloon') poly([[0, 0], [1, 0], [1, 0.76], [0.42, 0.76], [0.2, 1], [0.22, 0.76], [0, 0.76]]);
  else if (kind === 'shield') curve([0.5, 0], [0.65, 0.1, 0.85, 0.12, 1, 0.1], [1, 0.45], [1, 0.75, 0.75, 0.92, 0.5, 1], [0.25, 0.92, 0, 0.75, 0, 0.45], [0, 0.1], [0.15, 0.12, 0.35, 0.1, 0.5, 0]);
  else if (kind === 'ribbon') poly([[0, 0], [1, 0], [0.92, 0.5], [1, 1], [0, 1], [0.08, 0.5]]);
  else if (kind === 'drop') curve([0.5, 0], [0.6, 0.25, 1, 0.45, 1, 0.68], [1, 0.87, 0.78, 1, 0.5, 1], [0.22, 1, 0, 0.87, 0, 0.68], [0, 0.45, 0.4, 0.25, 0.5, 0]);
  else if (kind === 'ring') {
    p.ellipse(0, 0, w / 2, h / 2, 0, 0, 2 * Math.PI);
    p.closePath();
    const k = op.depth ?? 0.7;
    p.moveTo((w / 2) * k, 0);
    p.ellipse(0, 0, (w / 2) * k, (h / 2) * k, 0, 0, 2 * Math.PI, true);
  } else {
    const r = Math.min(op.round ?? 0, w / 2, h / 2);
    if (r) p.roundRect(-w / 2, -h / 2, w, h, r);
    else p.rect(-w / 2, -h / 2, w, h);
  }
  outlines.set(op, p);
  return p;
}
/** Maior raio que cabe no vértice b sem passar da metade dos lados. */
function reach(a, b, c) {
  const [ux, uy, vx, vy] = [a[0] - b[0], a[1] - b[1], c[0] - b[0], c[1] - b[1]];
  const [m, n] = [Math.hypot(ux, uy), Math.hypot(vx, vy)];
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (m * n || 1)));
  return (Math.min(m, n) / 2) * Math.tan(Math.acos(cos) / 2);
}

/* ---------- desenho ---------- */

function gradient(g, op, box) {
  const a = (op.fillAngle * Math.PI) / 180;
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const half = (Math.abs(Math.cos(a)) * box.w + Math.abs(Math.sin(a)) * box.h) / 2;
  const paint = g.createLinearGradient(cx - Math.cos(a) * half, cy - Math.sin(a) * half, cx + Math.cos(a) * half, cy + Math.sin(a) * half);
  paint.addColorStop(0, op.color);
  paint.addColorStop(1, op.color2);
  return paint;
}

/** Contornos e preenchimento, sem sombra e sem deformação. `tint` pinta tudo de uma cor. */
function front(g, op, tint = null) {
  g.save();
  const { box, lines } = flat(op);
  if (op.flipX || op.flipY) {
    // Espelha em volta do meio, para o objeto não sair do lugar.
    g.translate(2 * (op.flipX ? box.x + box.w / 2 : 0), 2 * (op.flipY ? box.y + box.h / 2 : 0));
    g.scale(op.flipX ? -1 : 1, op.flipY ? -1 : 1);
  }
  if (op.t === 'image') {
    const source = picture(op);
    g.imageSmoothingQuality = 'high';
    if (source) g.drawImage(source, box.x, box.y, box.w, box.h);
    g.restore();
    return;
  }
  const text = op.t === 'text';
  const each = (draw) => {
    if (!text) return draw(pathOf(op));
    for (const { y, spots } of lines) for (const [c, x] of spots) draw(c, x, y);
  };
  if (text) {
    g.scale(op.stretch, 1);
    g.font = cssFont(op);
    g.textAlign = 'left';
  }
  g.lineJoin = 'round';
  const open = isOpen(op);
  if (open) g.lineCap = 'round';
  for (const [width, color] of [[op.line2 && op.line + op.line2, op.lineColor2], [op.line, op.lineColor]]) {
    if (!width) continue;
    g.lineWidth = 2 * (width + half(op));
    g.strokeStyle = tint ?? color;
    each((...a) => (text ? g.strokeText(...a) : g.stroke(...a)));
  }
  if (open) {
    g.lineWidth = op.thick;
    g.strokeStyle = tint ?? (op.fill === 'gradient' ? gradient(g, op, box) : op.color);
    g.stroke(pathOf(op));
  } else if (op.fill !== 'none') {
    const area = text ? { ...box, x: box.x / op.stretch, w: box.w / op.stretch } : box;
    g.fillStyle = tint ?? (op.fill === 'gradient' ? gradient(g, op, area) : op.color);
    each((...a) => (text ? g.fillText(...a) : g.fill(...a)));
  } else if (op.line && !tint) {
    // Só contorno: abre o miolo, que o traço por fora também pintou.
    g.globalCompositeOperation = 'destination-out';
    each((...a) => (text ? g.fillText(...a) : g.fill(...a)));
  }
  g.restore();
}

const MAX_SPRITE = 12e6;
const sprites = new Map(); // desenhos prontos dos objetos deformados
/** Desenho achatado em pixels, com `k` pixels por unidade: usado quando há deformação ou recorte. */
function sprite(op, k) {
  const { x, y, rot, opacity, blend, clip, mask, guide, shadow, shadowAngle, shadowColor, shadowKind, ...look } = op;
  const box = flat(op).box;
  const map = warpOf(op);
  const m = edge(op) * Math.max(1, op.stretch ?? 1) + 2 / k;
  const area = { x: box.x - m, y: box.y - m, w: box.w + 2 * m, h: box.h + 2 * m };
  const to = map ? warpedBox(map, area) : area;
  k = Math.min(k, Math.sqrt(MAX_SPRITE / Math.max(area.w * area.h, to.w * to.h)));
  const key = `${k.toFixed(4)}${JSON.stringify(look)}`;
  let made = sprites.get(key);
  if (!made) {
    // Antes de deformar, desenha maior: as letras esticadas continuam nítidas.
    const q = map ? Math.min(k * 2, Math.max(k, Math.sqrt(MAX_SPRITE / (area.w * area.h)))) : k;
    let canvas = newCanvas(area.w * q, area.h * q);
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.setTransform(canvas.width / area.w, 0, 0, canvas.height / area.h, (-area.x * canvas.width) / area.w, (-area.y * canvas.height) / area.h);
    front(g, op);
    if (map) {
      const out = warpPixels(g.getImageData(0, 0, canvas.width, canvas.height), area, map, to, k);
      canvas = newCanvas(out.width, out.height);
      canvas.getContext('2d').putImageData(new ImageData(out.data, out.width, out.height), 0, 0);
    }
    made = { canvas, x: to.x, y: to.y, w: canvas.width / k, h: canvas.height / k };
    sprites.set(key, made);
  } else {
    sprites.delete(key); // volta para o fim da fila
    sprites.set(key, made);
  }
  while (sprites.size > 6) sprites.delete(sprites.keys().next().value);
  return made;
}

/** Desenha o objeto em `g`, que já está nas medidas da arte. `k` é quantos pixels vale cada unidade. */
function paint(g, op, k) {
  g.save();
  g.translate(op.x, op.y);
  g.rotate((op.rot * Math.PI) / 180);
  const flatWay = !warpOf(op) && !(op.fill === 'none' && op.line && op.t !== 'image' && !isOpen(op));
  // Girado, o desenho pronto é feito maior, para não perder nitidez.
  const made = flatWay && op.t !== 'image' ? null : sprite(op, op.rot % 90 ? k * 1.5 : k);
  const put = (canvas = made.canvas) => {
    g.imageSmoothingQuality = 'high';
    g.drawImage(canvas, made.x, made.y, made.w, made.h);
  };
  if (op.shadow) {
    const [dx, dy] = cast(op);
    let dark;
    if (made) {
      dark = newCanvas(made.canvas.width, made.canvas.height);
      const d = dark.getContext('2d');
      d.drawImage(made.canvas, 0, 0);
      d.globalCompositeOperation = 'source-in';
      d.fillStyle = op.shadowColor;
      d.fillRect(0, 0, dark.width, dark.height);
    }
    const steps = op.shadowKind === 'block' ? Math.min(400, Math.ceil(op.shadow * k)) : 1;
    for (let i = steps; i > 0; i--) {
      g.save();
      g.translate((dx * i) / steps, (dy * i) / steps);
      if (dark) put(dark);
      else front(g, op, op.shadowColor);
      g.restore();
    }
  }
  if (made) put();
  else front(g, op);
  g.restore();
}

/**
 * Coloca o objeto por cima do que já está em `g`. A arte começa em (x, y) de `g`
 * e cada unidade dela vale `k` pixels.
 */
export function compose(g, op, { x, y, k }) {
  const simple = op.opacity === 1 && op.blend === 'normal' && !op.clip && !hasMask(op);
  const { width, height } = g.canvas;
  const layer = simple ? null : newCanvas(width, height);
  const to = layer ? layer.getContext('2d') : g;
  to.save();
  to.setTransform(k, 0, 0, k, x, y);
  paint(to, op, k);
  to.restore();
  if (simple) return;
  if (hasMask(op)) applyMask(to, op, { x, y, k });
  if (op.clip) {
    to.globalCompositeOperation = 'destination-in';
    to.drawImage(g.canvas, 0, 0);
  }
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = op.opacity;
  g.globalCompositeOperation = op.blend === 'normal' ? 'source-over' : op.blend;
  g.drawImage(layer, 0, 0);
  g.restore();
}

/** Pinta o objeto dentro de um pedaço dos pixels da arte: { data, x, y, w, h }. */
export function stamp(op, area) {
  const canvas = newCanvas(area.w, area.h);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.putImageData(new ImageData(area.data, area.w, area.h), 0, 0);
  compose(g, op, { x: -area.x, y: -area.y, k: 1 });
  return g.getImageData(0, 0, area.w, area.h).data;
}

/** Miniatura para a lista de camadas. */
export function thumb(op, side = 76) {
  const b = bounds(op);
  const k = Math.min(side / b.w, side / b.h);
  const canvas = newCanvas(side, side);
  compose(canvas.getContext('2d'), { ...op, opacity: 1, blend: 'normal', clip: false }, { x: (side - b.w * k) / 2 - b.x * k, y: (side - b.h * k) / 2 - b.y * k, k });
  return canvas.toDataURL();
}
