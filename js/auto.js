// Preparo automático: olha a imagem e escolhe os ajustes. Tudo continua editável.
import { SEMI, analyze, borderColor, removeFlatBackground } from './core.js';

/** Ajustes neutros: a arte como foi enviada. */
export const UNTOUCHED = {
  bg: false, tol: 28, holes: false,
  solid: false, mode: 'soft', cut: 128,
  ht: '', lpi: 35, angle: 22.5, shirt: '#000000', ink: 1,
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

/**
 * Escolhe os ajustes para uma imagem. Altera os pixels recebidos, então passe uma cópia.
 * Devolve { settings, done }, em que `done` explica cada decisão.
 */
export function suggest(img) {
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
        return { settings, done };
      }
      Object.assign(settings, { bg: true, tol });
      done.push(noise > 6 ? 'Fundo liso removido, com tolerância maior por causa do ruído do arquivo.' : 'Fundo liso removido.');
      removeFlatBackground(img, { tolerance: tol });
    }
  }

  const { semi, map } = analyze(img, 0);
  if (semi > 0.03) {
    settings.ht = 'fade';
    done.push('Sombras e degradês transparentes viraram retícula.');
  } else if (semi > 0) {
    settings.solid = true;
    // Restos claros são sujeira; se a maioria é quase sólida, preserva mais.
    let strong = 0;
    let count = 0;
    for (let p = 0; p < map.length; p++) {
      if (map[p] !== SEMI) continue;
      count++;
      if (img.data[p * 4 + 3] >= 128) strong++;
    }
    settings.cut = strong / count > 0.6 ? 90 : 128;
    done.push('Pequenas áreas semitransparentes foram limpas.');
  }
  return { settings, done };
}
