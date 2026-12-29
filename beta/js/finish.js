// Técnicas de acabamento: moldura, borda rasgada, desgaste e respiros.
// Todas cortam a arte com borda seca, sem criar semitransparência, e usam medidas em mm.

const SIDE = 512; // lado do ladrilho de textura
const STEP = 0.15; // mm por pixel do ladrilho

function randomizer(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ruído suave que se repete sem emenda, com detalhes de `px` por `py` pixels. */
function smoothNoise(px, py, random) {
  const nx = SIDE / px;
  const ny = SIDE / py;
  const grid = Float32Array.from({ length: nx * ny }, random);
  const ease = (t) => t * t * (3 - 2 * t);
  const out = new Float32Array(SIDE * SIDE);
  for (let y = 0, p = 0; y < SIDE; y++) {
    const gy = Math.floor(y / py);
    const ty = ease(y / py - gy);
    const r0 = gy * nx;
    const r1 = ((gy + 1) % ny) * nx;
    for (let x = 0; x < SIDE; x++, p++) {
      const gx = Math.floor(x / px);
      const tx = ease(x / px - gx);
      const next = (gx + 1) % nx;
      const top = grid[r0 + gx] + (grid[r0 + next] - grid[r0 + gx]) * tx;
      const low = grid[r1 + gx] + (grid[r1 + next] - grid[r1 + gx]) * tx;
      out[p] = top + (low - top) * ty;
    }
  }
  return out;
}

function layers(list, random) {
  const out = new Float32Array(SIDE * SIDE);
  for (const [px, py, weight] of list) {
    const n = smoothNoise(px, py, random);
    for (let p = 0; p < out.length; p++) out[p] += n[p] * weight;
  }
  return out;
}

/** Distância até a divisa entre células irregulares: perto de zero, há uma rachadura. */
function cracks(size, random) {
  const n = SIDE / size;
  const dots = Array.from({ length: n * n }, () => [random(), random()]);
  const bend = layers([[32, 32, 14], [8, 8, 5]], random);
  const out = new Float32Array(SIDE * SIDE);
  for (let y = 0, p = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++, p++) {
      const px = (x + bend[p]) / size;
      const py = (y + bend[(p * 7 + 911) % bend.length] * 0.3 + bend[p]) / size;
      const cx = Math.floor(px);
      const cy = Math.floor(py);
      let first = 9;
      let second = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const dot = dots[((cy + j + n) % n) * n + ((cx + i + n) % n)];
          const d = Math.hypot(cx + i + dot[0] - px, cy + j + dot[1] - py);
          if (d < first) [first, second] = [d, first];
          else if (d < second) second = d;
        }
      }
      out[p] = second - first;
    }
  }
  return out;
}

/** Troca cada valor pela posição dele na fila, para que "20%" apague mesmo 20%. */
function ranked(values) {
  const order = new Uint32Array(values.length).map((_, i) => i);
  order.sort((a, b) => values[a] - values[b]);
  const out = new Float32Array(values.length);
  order.forEach((p, k) => (out[p] = (k + 0.5) / values.length));
  return out;
}

const MAKERS = {
  grain: (r) => layers([[16, 16, 1], [8, 8, 1], [4, 4, 0.8]], r),
  scratch: (r) => layers([[4, 64, 1], [8, 128, 0.6], [4, 16, 0.5]], r),
  crack: (r) => cracks(32, r),
  patch: (r) => layers([[128, 128, 1], [64, 64, 0.6]], r),
  torn: (r) => layers([[64, 64, 1], [32, 32, 0.7], [16, 16, 0.5], [4, 4, 0.35]], r),
  dots: (r) => layers([[8, 8, 1], [4, 4, 0.3]], r),
};
const made = {};
/** Ladrilho com valores de 0 a 1 igualmente distribuídos. Sempre o mesmo desenho. */
export const texture = (name) => (made[name] ??= ranked(MAKERS[name](randomizer(7))));
export const TEXTURE_SIDE = SIDE;

/** Se a arte usa alguma destas técnicas. */
export const hasFinish = (s) => Boolean(s.frame || s.rough || s.wear || s.vent);

/**
 * Aplica as técnicas nos pixels da arte, no tamanho impresso.
 * - frame: 'ellipse' ou 'rounded' recorta a arte nessa forma. rough: borda rasgada, em mm.
 * - wear: quanto da tinta falta, em %. wearKind: 'grain', 'scratch' ou 'crack'. wearSize: escala.
 * - vent: 'line' ou 'hole' abre respiros. ventOpen: % aberta. ventGap: mm entre eles. ventAngle: graus.
 */
export function finish(img, { dpi, frame = '', rough = 0, wear = 0, wearKind = 'grain', wearSize = 1, vent = '', ventOpen = 25, ventGap = 1.2, ventAngle = 75 }) {
  const { data, width, height } = img;
  const mm = dpi / 25.4;
  const worn = wear ? texture(wearKind) : null;
  const patch = wear ? texture('patch') : null;
  const torn = rough ? texture('torn') : null;
  const at = 1 / (mm * STEP);
  const atWear = at / wearSize;
  const wrap = SIDE - 1;
  const pick = (tile, x, y, k) => tile[(((y * k) | 0) & wrap) * SIDE + (((x * k) | 0) & wrap)];
  const share = wear / 100;
  const halfW = width / 2;
  const halfH = height / 2;
  const corner = 0.12 * Math.min(width, height);
  const t = (ventAngle * Math.PI) / 180;
  // 0° é uma linha horizontal e 90°, uma vertical.
  const ux = Math.sin(t) / (ventGap * mm);
  const uy = Math.cos(t) / (ventGap * mm);
  const open = ventOpen / 100;
  const radius = Math.sqrt(open / Math.PI);
  const cut = frame || rough;

  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (!data[i]) continue;
      if (cut) {
        const dx = Math.abs(x + 0.5 - halfW);
        const dy = Math.abs(y + 0.5 - halfH);
        let inside; // pixels até a borda, por dentro
        if (frame === 'ellipse') inside = (1 - Math.hypot(dx / halfW, dy / halfH)) * Math.min(halfW, halfH);
        else if (frame === 'rounded') {
          const qx = dx - halfW + corner;
          const qy = dy - halfH + corner;
          inside = corner - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
        } else inside = Math.min(halfW - dx, halfH - dy);
        if (inside < (torn ? pick(torn, x, y, at) * rough * mm : 0)) {
          data[i] = 0;
          continue;
        }
      }
      // O desgaste varia de região para região, como em uma camiseta usada.
      if (worn && pick(worn, x, y, atWear) < share * (0.3 + 1.4 * pick(patch, x, y, atWear * 0.6))) {
        data[i] = 0;
        continue;
      }
      if (vent) {
        const u = x * ux + y * uy;
        const a = u - Math.floor(u);
        if (vent === 'line') {
          if (a < open) data[i] = 0;
        } else {
          const v = y * ux - x * uy;
          if (Math.hypot(a - 0.5, v - Math.floor(v) - 0.5) < radius) data[i] = 0;
        }
      }
    }
  }
}
