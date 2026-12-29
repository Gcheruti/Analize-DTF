// Deformações de texto, formas e imagens: arco, arqueado, bandeira, onda, peixe e outras.
// As curvas de cada estilo foram traduzidas do PhotoCraft (crates/geom/src/warp.rs),
// Copyright (c) 2026 ArtCraft Team and the PhotoCraft contributors, licença MIT:
// veja ../licenses/photocraft-MIT.txt. O desenho dos pixels é nosso.

export const STYLES = {
  arc: 'Arco', arcLower: 'Arco inferior', arcUpper: 'Arco superior', arch: 'Arqueado', bulge: 'Saliência',
  shellLower: 'Concha inferior', shellUpper: 'Concha superior', flag: 'Bandeira', wave: 'Onda', fish: 'Peixe',
  rise: 'Subir', fisheye: 'Olho de peixe', inflate: 'Inflar', squeeze: 'Apertar', twist: 'Torcer',
};

const four = (f) => [0, 1, 2, 3].map(f);
const rest = () => four((j) => four((i) => [i / 3, j / 3]));

/** Borda na altura `y`, curvada em um arco de círculo que mantém as pontas. */
function edgeArc(y, b, up, h) {
  if (Math.abs(b) < 1e-9) return four((i) => [i / 3, y]);
  const th = Math.abs(b) * Math.PI;
  const k = ((4 / 3) * Math.tan(th / 4) * 0.5) / Math.sin(th / 2);
  const s = b > 0 === up ? -1 : 1;
  const [c, n] = [Math.cos(th / 2), Math.sin(th / 2)];
  const dy = (s * k * n) / h;
  return [[0, y], [k * c, y + dy], [1 - k * c, y + dy], [1, y]];
}

/** Todas as linhas viram arcos em volta de um mesmo centro. */
function arcGrid(b, h) {
  if (Math.abs(b) < 1e-9) return rest();
  const up = b > 0;
  const th = Math.abs(b) * Math.PI;
  const r = 0.5 / Math.sin(th / 2);
  const k = (4 / 3) * Math.tan(th / 4);
  const s = up ? -1 : 1;
  const cy = up ? h + r * Math.cos(th / 2) : -r * Math.cos(th / 2);
  return four((j) => {
    const v = j / 3;
    const big = r + h * (up ? 1 - v : v);
    const at = (a) => [0.5 + big * Math.sin(a), cy + s * big * Math.cos(a)];
    const tangent = (a) => [Math.cos(a), -s * Math.sin(a)];
    const [p0, p3, t0, t1] = [at(-th / 2), at(th / 2), tangent(-th / 2), tangent(th / 2)];
    const l = k * big;
    return [p0, [p0[0] + l * t0[0], p0[1] + l * t0[1]], [p3[0] - l * t1[0], p3[1] - l * t1[1]], p3].map((p) => [p[0], p[1] / h]);
  });
}

const blendRows = (top, bottom) => four((j) => four((i) => top[i].map((v, c) => v + ((bottom[i][c] - v) * j) / 3)));
const INNER = [[1, 1, -1, -1], [1, 2, 1, -1], [2, 1, -1, 1], [2, 2, 1, 1]];

/** Malha de controle 4 × 4 do estilo. `b`, `hd` e `vd` vão de -1 a 1; `h` é altura dividida por largura. */
export function gridOf(style, b, hd, vd, h) {
  let g = rest();
  if (style === 'arc') g = arcGrid(b, h);
  else if (style === 'arch') g = four((j) => edgeArc(j / 3, b, true, h));
  else if (style === 'bulge') g = blendRows(edgeArc(0, b, true, h), edgeArc(1, b, false, h));
  else if (style === 'arcLower') g = blendRows(g[0], edgeArc(1, b, false, h));
  else if (style === 'arcUpper') g = blendRows(edgeArc(0, b, true, h), g[3]);
  else if (style === 'shellLower' || style === 'shellUpper') {
    const low = style === 'shellLower';
    const a = arcGrid(low ? -b : b, h);
    const [edge, near] = low ? [3, 2] : [0, 1];
    g[edge] = a[edge];
    g[near][0] = a[near][0];
    g[near][3] = a[near][3];
  } else if (style === 'flag') {
    for (const row of g) {
      row[1][1] -= 2 * b;
      row[2][1] += 2 * b;
    }
  } else if (style === 'wave') {
    for (const row of [g[1], g[2]]) {
      row[1][1] += (4 / 3) * b;
      row[2][1] -= (4 / 3) * b;
    }
  } else if (style === 'fish') {
    g.forEach((row, j) => {
      const f = [-2, -2 / 3, 2 / 3, 2][j];
      row[1][1] += f * b;
      row[2][1] -= f * b;
    });
  } else if (style === 'rise') {
    for (const row of g) {
      row[0][1] += 2 * b;
      row[1][1] += 2 * b;
    }
  } else if (style === 'fisheye') {
    for (const [j, i, dx, dy] of INNER) {
      g[j][i][0] += (dx * 2 * b) / 3;
      g[j][i][1] += (dy * 2 * b) / 3;
    }
  } else if (style === 'inflate' || style === 'squeeze') {
    const s = style === 'inflate' ? 1 : -1;
    for (const i of [1, 2]) {
      g[0][i][1] -= b / 3;
      g[3][i][1] += b / 3;
      g[i][0][0] -= (s * b) / 3;
      g[i][3][0] += (s * b) / 3;
    }
    for (const [j, i, dx, dy] of INNER) {
      g[j][i][0] += (s * dx * b) / 9;
      g[j][i][1] += (dy * b) / 9;
    }
  } else if (style === 'twist') {
    const a = Math.abs(b);
    const [first, second] = b >= 0 ? [0, 1] : [1, 0];
    g[1][1][first] += a;
    g[1][2][second] += b >= 0 ? a : -a;
    g[2][1][second] += b >= 0 ? -a : a;
    g[2][2][first] -= a;
  }
  if (vd) {
    const moved = (row, s) => {
      const m = [(row[0][0] + row[3][0]) / 2, (row[0][1] + row[3][1]) / 2];
      return row.map((p) => p.map((v, c) => m[c] + (v - m[c]) * s - v));
    };
    const [d0, d3] = [moved(g[0], 1 - vd), moved(g[3], 1 + vd)];
    g.forEach((row, j) => row.forEach((p, i) => [0, 1].forEach((c) => (p[c] += d0[i][c] + ((d3[i][c] - d0[i][c]) * j) / 3))));
  }
  if (hd) {
    for (const i of [0, 1, 2, 3]) {
      const s = 1 + hd * ((2 * i) / 3 - 1);
      const m = [0, 1].map((c) => (g[0][i][c] + g[3][i][c]) / 2);
      for (const row of g) row[i] = row[i].map((v, c) => m[c] + (v - m[c]) * s);
    }
  }
  return g;
}

const bernstein = (t) => {
  const s = 1 - t;
  return [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
};

/**
 * Função que leva um ponto da caixa { x, y, w, h } ao lugar dele depois da deformação.
 * `warp` é { style, bend, h, v }, em porcentagem. Sem deformação, devolve null.
 */
export function warper(warp, box) {
  if (!warp || !STYLES[warp.style] || !(warp.bend || warp.h || warp.v) || !(box.w > 0 && box.h > 0)) return null;
  const pct = (v) => Math.max(-1, Math.min(1, (v || 0) / 100));
  const grid = gridOf(warp.style, pct(warp.bend), pct(warp.h), pct(warp.v), box.h / box.w);
  return (x, y) => {
    const bu = bernstein((x - box.x) / box.w);
    const bv = bernstein((y - box.y) / box.h);
    let [px, py] = [0, 0];
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const w = bu[i] * bv[j];
        px += w * grid[j][i][0];
        py += w * grid[j][i][1];
      }
    }
    return [box.x + px * box.w, box.y + py * box.h];
  };
}

/** Caixa que envolve a área `area` depois de deformada. */
export function warpedBox(map, area) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const N = 24;
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const [x, y] = map(area.x + (area.w * i) / N, area.y + (area.h * j) / N);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Deforma pixels. `src` cobre a área `from` e o resultado cobre a área `to`, com `scale` pixels por unidade.
 * A malha é dividida em triângulos pequenos, e cada ponto é lido com interpolação.
 */
export function warpPixels(src, from, map, to, scale) {
  const width = Math.max(1, Math.ceil(to.w * scale));
  const height = Math.max(1, Math.ceil(to.h * scale));
  const out = new Uint8ClampedArray(width * height * 4);
  const cols = Math.max(8, Math.min(96, Math.round(src.width / 14)));
  const rows = Math.max(8, Math.min(96, Math.round(src.height / 14)));
  const points = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const [x, y] = map(from.x + (from.w * i) / cols, from.y + (from.h * j) / rows);
      points.push({ x: (x - to.x) * scale, y: (y - to.y) * scale, u: (src.width * i) / cols, v: (src.height * j) / rows });
    }
  }
  const at = (i, j) => points[j * (cols + 1) + i];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
      triangle(src, out, width, height, a, b, c);
      triangle(src, out, width, height, d, c, b);
    }
  }
  return { data: out, width, height };
}

function triangle(src, out, width, height, a, b, c) {
  const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  if (Math.abs(det) < 1e-9) return;
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x) - 0.5));
  const x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y) - 0.5));
  const y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
  const slack = -1e-6; // a divisa entre dois triângulos é dos dois, para não abrir fresta
  const { data, width: sw, height: sh } = src;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const [px, py] = [x + 0.5 - a.x, y + 0.5 - a.y];
      const s = (px * (c.y - a.y) - (c.x - a.x) * py) / det;
      const t = ((b.x - a.x) * py - px * (b.y - a.y)) / det;
      if (s < slack || t < slack || s + t > 1 - slack) continue;
      const u = a.u + s * (b.u - a.u) + t * (c.u - a.u) - 0.5;
      const v = a.v + s * (b.v - a.v) + t * (c.v - a.v) - 0.5;
      const [ux, vy] = [Math.floor(u), Math.floor(v)];
      const [fx, fy] = [u - ux, v - vy];
      let [r, g, bl, al] = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const [sx, sy] = [ux + (k & 1), vy + (k >> 1)];
        if (sx < 0 || sy < 0 || sx >= sw || sy >= sh) continue;
        const o = (sy * sw + sx) * 4;
        const w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy) * data[o + 3];
        r += data[o] * w;
        g += data[o + 1] * w;
        bl += data[o + 2] * w;
        al += w;
      }
      const o = (y * width + x) * 4;
      if (al < 0.5) {
        out[o + 3] = 0;
        continue;
      }
      out[o] = r / al;
      out[o + 1] = g / al;
      out[o + 2] = bl / al;
      out[o + 3] = al;
    }
  }
}
