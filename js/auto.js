// Preparo automático: olha a imagem e escolhe os ajustes. Tudo continua editável.
import { SEMI, analyze, borderColor, countSpecks, removeFlatBackground, removeSpecks } from './core.js';

/** Ajustes neutros: a arte como foi enviada. */
export const UNTOUCHED = {
  bg: false, tol: 28, holes: false,
  solid: false, mode: 'soft', cut: 128,
  black: 0, white: 255, sat: 0, sharp: 0,
  specks: 0, thick: false,
  outline: 0, outColor: '#ffffff',
  ht: '', lpi: 40, angle: 22.5, shirt: '#000000', ink: 1, shape: 'round',
};

const hex = (color) => `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;

/** Quanto da borda tem a mesma cor, e quanto essa cor varia (ruído de JPG). */
function readBorder({ data, width, height }, color) {
  const near = [];
  let total = 0;
  const look = (x, y) => {
    const i = (y * width + x) * 4;
    total++;
    if (data[i + 3] < 250) return;
    const d = Math.max(...color.map((c, k) => Math.abs(data[i + k] - c)));
    if (d <= 40) near.push(d);
  };
  for (let x = 0; x < width; x++) {
    look(x, 0);
    look(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    look(0, y);
    look(width - 1, y);
  }
  near.sort((a, b) => a - b);
  return { share: near.length / total, noise: near[Math.floor(near.length * 0.99)] ?? 0 };
}

/** Parte da arte que se dissolve aos poucos na cor do fundo, como um brilho. */
function glowShare({ data }, color, tol) {
  let art = 0;
  let glow = 0;
  for (let i = 0; i < data.length; i += 4) {
    const d = Math.max(...color.map((c, k) => Math.abs(data[i + k] - c)));
    if (d <= tol) continue;
    art++;
    if (d < 100) glow++;
  }
  return art ? glow / art : 0;
}

/** Separa foto de desenho chapado, e mede onde ficam o tom mais escuro e o mais claro. */
function readTones({ data }) {
  const colors = new Map();
  const light = new Uint32Array(256);
  let n = 0;
  const step = Math.max(1, Math.floor(data.length / 4 / 200000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    if (data[i + 3] < 128) continue;
    n++;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    colors.set(key, (colors.get(key) ?? 0) + 1);
    light[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])]++;
  }
  const at = (share) => {
    let sum = 0;
    for (let v = 0; v < 256; v++) if ((sum += light[v]) >= n * share) return v;
    return 255;
  };
  // Em um desenho chapado, poucas cores cobrem quase tudo.
  const top = [...colors.values()].sort((a, b) => b - a).slice(0, 12).reduce((sum, c) => sum + c, 0);
  return { photo: n > 0 && top / n < 0.6, dark: at(0.01), bright: at(0.99) };
}

/** Contraste e nitidez, só para fotos: em logotipo, mudar a cor seria erro. */
function tuneColor(img, settings, done, blackPoint = true) {
  const { photo, dark, bright } = readTones(img);
  if (!photo) return;
  if (blackPoint && dark > 16) settings.black = Math.min(60, dark);
  if (bright < 235) settings.white = Math.max(170, bright);
  if (settings.black || settings.white < 255) done.push('Foto apagada ganhou contraste.');
  settings.sharp = 25;
  done.push('Nitidez leve na foto.');
}

/**
 * Escolhe os ajustes para uma imagem. Altera os pixels recebidos, então passe uma cópia.
 * `ppmm` é quantos pixels a arte terá por milímetro impresso, e `fine`, o traço mínimo em mm.
 * Devolve { settings, done, ground }: `done` explica cada decisão e `ground` é a cor da borda.
 */
export function suggest(img, { ppmm = 11.8, fine = 0.5 } = {}) {
  const settings = { ...UNTOUCHED };
  const done = [];
  const border = borderColor(img);

  if (border) {
    const { share, noise } = readBorder(img, border.color);
    if (share > 0.9) {
      const tol = Math.max(16, Math.min(60, noise + 12));
      const dark = Math.max(...border.color) < 50;
      if (dark && glowShare(img, border.color, tol) > 0.25) {
        // Recortar um brilho deixaria uma borda dura. Em pontos, ele some na camiseta.
        Object.assign(settings, { ht: 'full', shirt: hex(border.color) });
        done.push('Fundo escuro com brilho virou retícula, para camiseta da mesma cor.');
        tuneColor(img, settings, done, false);
        return { settings, done, ground: border.color };
      }
      Object.assign(settings, { bg: true, tol });
      done.push(noise > 6 ? 'Fundo liso removido, com tolerância maior por causa do ruído do arquivo.' : 'Fundo liso removido.');
      removeFlatBackground(img, { tolerance: tol });
    }
  }
  tuneColor(img, settings, done);

  // Muitas ilhas pequenas são uma retícula que já veio pronta: não mexer nela.
  const islands = countSpecks(img, 0.6 * ppmm);
  const dotted = islands.count > 300;
  if (dotted) done.push('A arte já tem retícula, então os pontos foram preservados.');
  else if (islands.count && islands.share < 0.005) {
    settings.specks = 0.6;
    done.push(islands.count === 1 ? 'Um ponto solto foi apagado.' : `${islands.count} pontos soltos foram apagados.`);
    removeSpecks(img, 0.6 * ppmm);
  }

  const report = analyze(img, dotted ? 0 : fine * ppmm);
  if (report.fine > 0.001 && report.fine < 0.5) {
    settings.thick = true;
    done.push(`Traços com menos de ${String(fine).replace('.', ',')} mm foram reforçados.`);
  }
  if (report.semi > 0.03) {
    settings.ht = 'fade';
    done.push('Sombras e degradês transparentes viraram retícula.');
  } else if (report.semi > 0) {
    settings.solid = true;
    // Restos claros são sujeira; se a maioria é quase sólida, preserva mais.
    let strong = 0;
    let count = 0;
    for (let p = 0; p < report.map.length; p++) {
      if (report.map[p] !== SEMI) continue;
      count++;
      if (img.data[p * 4 + 3] >= 128) strong++;
    }
    settings.cut = strong / count > 0.6 ? 90 : 128;
    done.push('Pequenas áreas semitransparentes foram limpas.');
  }
  return { settings, done, ground: border?.color ?? null };
}

/** Pontos de partida para tipos de trabalho. Partem do automático e mudam só o que importa. */
export const RECIPES = {
  auto: { change: () => ({}), note: '' },
  logo: {
    change: () => ({ solid: true, mode: 'medium', ht: '', thick: true, black: 0, white: 255, sharp: 0 }),
    note: 'Receita logo e texto: contorno firme, sem retícula.',
  },
  darkShirt: {
    change: (s, ground) => ({ bg: s.bg && !(ground && Math.max(...ground) < 80), solid: false, ht: 'full', shirt: '#000000', sat: 15, sharp: 30, thick: false, specks: 0 }),
    note: 'Receita foto em camiseta preta: o preto da arte fica vazado.',
  },
  lightShirt: {
    change: (s, ground) => ({ bg: s.bg && !(ground && Math.min(...ground) > 175), solid: false, ht: 'full', shirt: '#ffffff', sat: 10, sharp: 30, thick: false, specks: 0 }),
    note: 'Receita foto em camiseta branca: o branco da arte fica vazado.',
  },
  pureColor: {
    change: (s, ground) => {
      const white = Boolean(ground && Math.min(...ground) > 175);
      return { bg: s.bg && !(ground && (white || Math.max(...ground) < 80)), solid: false, ht: 'color', shirt: ground && (white || Math.max(...ground) < 80) ? hex(ground) : '#000000', lpi: 40, shape: 'round', angle: 22.5, thick: false, specks: 0 };
    },
    note: 'Receita cores puras: pontos de até 7 cores, e a camiseta aparece entre eles.',
  },
  vintage: {
    change: (s) => ({ solid: false, ht: 'full', shirt: s.ht === 'full' ? s.shirt : '#000000', lpi: 18, shape: 'line', angle: 45, sat: -20, thick: false }),
    note: 'Receita vintage: retícula em linhas grandes.',
  },
  sticker: {
    change: (s) => ({ outline: 2, outColor: '#ffffff', solid: true, mode: 'medium', ht: '', thick: s.thick }),
    note: 'Receita adesivo: contorno branco de 2 mm.',
  },
};

export function applyRecipe(name, { settings, done, ground }) {
  const { change, note } = RECIPES[name];
  if (!note) return { settings, done };
  const next = { ...settings, ...change(settings, ground) };
  // Mantém só as explicações que ainda valem depois da receita.
  const still = done.filter((d) => (next.bg && /^Fundo liso/.test(d)) || /já tem/.test(d));
  return { settings: next, done: [note, ...still] };
}
