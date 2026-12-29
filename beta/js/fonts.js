// Fontes para os textos: as do site (livres, na pasta fonts) e as que a pessoa trouxer.
import { loadFonts, saveFont } from './store.js';

// [nome, arquivo, variações]. n normal, b negrito, i itálico, x negrito itálico.
export const GROUPS = {
  'Fortes, para título': [['Anton', 'anton', 'n'], ['Bebas Neue', 'bebas-neue', 'n'], ['Archivo Black', 'archivo-black', 'n'], ['Alfa Slab One', 'alfa-slab-one', 'n'], ['Bungee', 'bungee', 'n'], ['Black Ops One', 'black-ops-one', 'n'], ['Righteous', 'righteous', 'n'], ['Graduate', 'graduate', 'n']],
  'Simples': [['Montserrat', 'montserrat', 'nbix'], ['Poppins', 'poppins', 'nbix'], ['Oswald', 'oswald', 'nb'], ['Inter', 'inter', 'nbix'], ['Roboto Slab', 'roboto-slab', 'nb']],
  'À mão': [['Permanent Marker', 'permanent-marker', 'n'], ['Pacifico', 'pacifico', 'n'], ['Lobster', 'lobster', 'n'], ['Dancing Script', 'dancing-script', 'nb'], ['Great Vibes', 'great-vibes', 'n'], ['Satisfy', 'satisfy', 'n'], ['Caveat', 'caveat', 'nb']],
  'Clássicas': [['Playfair Display', 'playfair-display', 'nbix'], ['Abril Fatface', 'abril-fatface', 'n'], ['Cinzel', 'cinzel', 'nb']],
  'De estilo': [['Bangers', 'bangers', 'n'], ['Luckiest Guy', 'luckiest-guy', 'n'], ['Rye', 'rye', 'n'], ['Pirata One', 'pirata-one', 'n'], ['UnifrakturCook', 'unifrakturcook', 'b'], ['Metal Mania', 'metal-mania', 'n'], ['Creepster', 'creepster', 'n'], ['Press Start 2P', 'press-start-2p', 'n'], ['Special Elite', 'special-elite', 'n'], ['Monoton', 'monoton', 'n']],
};
const STYLE = { n: ['400', 'normal'], b: ['700', 'normal'], i: ['400', 'italic'], x: ['700', 'italic'] };
const FILE = { n: '400', b: '700', i: '400i', x: '700i' };
const known = new Map(); // nome -> variações
const mine = new Set();

for (const [name, file, kinds] of Object.values(GROUPS).flat()) {
  known.set(name, kinds);
  for (const k of kinds) {
    const [weight, style] = STYLE[k];
    document.fonts.add(new FontFace(name, `url(${new URL(`../fonts/${file}-${FILE[k]}.woff2`, import.meta.url)})`, { weight, style }));
  }
}

export const mineList = () => [...mine].sort((a, b) => a.localeCompare(b));
export const exists = (name) => known.has(name);
export const cssFont = (op, size = op.size) => `${op.italic ? 'italic' : 'normal'} ${op.bold ? 700 : 400} ${size}px "${op.font}", "Inter", sans-serif`;

/** Baixa a fonte antes de desenhar. Se ela não existir mais, o texto sai na fonte padrão. */
export async function ready(op) {
  if (op.t !== 'text') return;
  await Promise.all([document.fonts.load(cssFont(op, 40), op.text || 'A'), document.fonts.load('400 40px "Inter"')]).catch(() => {});
}
export const isReady = (op) => op.t !== 'text' || document.fonts.check(cssFont(op, 40), op.text || 'A');

async function register(name, data) {
  const face = new FontFace(name, data);
  await face.load(); // recusa arquivo que não é fonte
  document.fonts.add(face);
  mine.add(name);
}

/** Acrescenta um arquivo TTF, OTF ou WOFF e o guarda neste navegador. Devolve o nome. */
export async function addFont(file, given) {
  const data = await file.arrayBuffer();
  const name = (given ?? file.name.replace(/\.[^.]+$/, '')).replace(/["\\]/g, '').trim() || 'Minha fonte';
  if (known.has(name) || mine.has(name)) return name;
  await register(name, data.slice(0));
  await saveFont(name, data);
  return name;
}

/** Fontes que a pessoa trouxe antes. */
export async function restoreFonts() {
  for (const [name, data] of await loadFonts()) await register(name, data).catch(() => {});
}
