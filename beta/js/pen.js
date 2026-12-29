// Geometria da caneta. Um ponto é { x, y, ix, iy, ox, oy }: o lugar dele e as duas alças,
// a que chega (i) e a que sai (o). Num canto vivo, as alças ficam em cima do ponto.

export const corner = (x, y) => ({ x, y, ix: x, iy: y, ox: x, oy: y });
export const isCorner = (n) => n.ix === n.x && n.iy === n.y && n.ox === n.x && n.oy === n.y;
export const mapNode = (n, f) => {
  const [[x, y], [ix, iy], [ox, oy]] = [f(n.x, n.y), f(n.ix, n.iy), f(n.ox, n.oy)];
  return { x, y, ix, iy, ox, oy };
};

/** Trechos do desenho: pares de pontos vizinhos, com a volta ao começo se for fechado. */
export function segments(nodes, closed) {
  const list = [];
  for (let i = 0; i + 1 < nodes.length; i++) list.push([nodes[i], nodes[i + 1], i]);
  if (closed && nodes.length > 1) list.push([nodes.at(-1), nodes[0], nodes.length - 1]);
  return list;
}
const cubic = (a, b, c, d, t) => {
  const s = 1 - t;
  return s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d;
};
export const pointAt = ([p, q], t) => [cubic(p.x, p.ox, q.ix, q.x, t), cubic(p.y, p.oy, q.iy, q.y, t)];

/** Onde a curva muda de direção entre 0 e 1. */
function turns(a, b, c, d) {
  const [A, B, C] = [d - 3 * c + 3 * b - a, 2 * (c - 2 * b + a), b - a];
  if (Math.abs(A) < 1e-9) return Math.abs(B) < 1e-9 ? [] : [-C / B];
  const D = B * B - 4 * A * C;
  return D < 0 ? [] : [(-B + Math.sqrt(D)) / (2 * A), (-B - Math.sqrt(D)) / (2 * A)];
}

export function boxOfNodes(nodes, closed) {
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  for (const seg of segments(nodes, closed)) {
    const [p, q] = seg;
    for (const t of [...turns(p.x, p.ox, q.ix, q.x), ...turns(p.y, p.oy, q.iy, q.y)]) {
      if (t <= 0 || t >= 1) continue;
      const [x, y] = pointAt(seg, t);
      xs.push(x);
      ys.push(y);
    }
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Lugar do traçado mais perto de (x, y): { i, t, d }. */
export function nearest(nodes, closed, x, y) {
  let best = null;
  for (const seg of segments(nodes, closed)) {
    for (let k = 1; k < 40; k++) {
      const [px, py] = pointAt(seg, k / 40);
      const d = Math.hypot(px - x, py - y);
      if (!best || d < best.d) best = { i: seg[2], t: k / 40, d };
    }
  }
  return best;
}

/** Põe um ponto novo no traçado sem mudar o desenho. */
export function insert(nodes, i, t) {
  const p = nodes[i];
  const q = nodes[(i + 1) % nodes.length];
  const mix = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const [a, b, c] = [mix([p.x, p.y], [p.ox, p.oy]), mix([p.ox, p.oy], [q.ix, q.iy]), mix([q.ix, q.iy], [q.x, q.y])];
  const [d, e] = [mix(a, b), mix(b, c)];
  const m = mix(d, e);
  const next = nodes.map((n) => ({ ...n }));
  Object.assign(next[i], { ox: a[0], oy: a[1] });
  Object.assign(next[(i + 1) % nodes.length], { ix: c[0], iy: c[1] });
  const straight = p.ox === p.x && p.oy === p.y && q.ix === q.x && q.iy === q.y;
  if (straight) {
    Object.assign(next[i], { ox: p.x, oy: p.y });
    Object.assign(next[(i + 1) % nodes.length], { ix: q.x, iy: q.y });
  }
  next.splice(i + 1, 0, straight ? corner(...m) : { x: m[0], y: m[1], ix: d[0], iy: d[1], ox: e[0], oy: e[1] });
  return next;
}

/** Alterna entre canto vivo e curva suave, na direção dos vizinhos. */
export function toggleSmooth(nodes, i, closed) {
  const n = nodes[i];
  if (!isCorner(n)) return nodes.map((m, k) => (k === i ? corner(n.x, n.y) : m));
  const last = nodes.length - 1;
  const before = nodes[i ? i - 1 : closed ? last : i];
  const after = nodes[i < last ? i + 1 : closed ? 0 : i];
  const [dx, dy] = [(after.x - before.x) / 6, (after.y - before.y) / 6];
  return nodes.map((m, k) => (k === i ? { ...n, ix: n.x - dx, iy: n.y - dy, ox: n.x + dx, oy: n.y + dy } : m));
}
