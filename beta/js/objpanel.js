// Painéis dos objetos da arte: Propriedades, barra de opções, lista de fontes e camadas da arte aberta.
// Quem guarda e desfaz é o app (`host`); aqui só se lê e se pede mudança.

import * as fonts from './fonts.js';
import * as objects from './objects.js';

const $ = (id) => document.getElementById(id);
const all = (q) => [...document.querySelectorAll(q)];
const fmt = (n, digits = 1) => !Number.isFinite(n) ? '' : n.toLocaleString('pt-BR', { maximumFractionDigits: digits, useGrouping: false });
let host;

/* ---------- medidas: na tela em pt, mm e cm; no objeto, em pixels da arte ---------- */

// Cada item: [ler do objeto, gravar no objeto, mínimo, máximo]. `s` é pixels por cm impresso.
const pct = (key, lo, hi) => [(o) => o[key] * 100, (v) => ({ [key]: v / 100 }), lo, hi];
const mm = (key) => [(o, s) => ((o[key] ?? 0) / s) * 10, (v, o, s) => ({ [key]: (v / 10) * s }), 0, 200];
const plain = (key, lo, hi) => [(o) => o[key], (v) => ({ [key]: v }), lo, hi];
const bent = (key) => [(o) => o.warp[key], (v, o) => ({ warp: { ...o.warp, [key]: v } }), -100, 100];
const FIELDS = {
  size: [(o, s) => ((o.size / s) * 72) / 2.54, (v, o, s) => ({ size: (v * 2.54 * s) / 72 }), 2, 3000],
  leading: pct('leading', 30, 400),
  stretch: pct('stretch', 5, 1000),
  opacity: pct('opacity', 1, 100),
  track: plain('track', -300, 3000),
  rot: plain('rot', -360, 360),
  fillAngle: plain('fillAngle', 0, 360),
  shadowAngle: plain('shadowAngle', -180, 180),
  sides: [(o) => o.sides ?? { star: 5, burst: 16 }[o.kind] ?? 6, (v) => ({ sides: Math.round(v) }), 3, 60],
  depth: [(o) => (o.depth ?? { star: 0.4, ring: 0.7 }[o.kind] ?? 0.75) * 100, (v) => ({ depth: v / 100 }), 5, 98],
  line: mm('line'),
  line2: mm('line2'),
  shadow: mm('shadow'),
  thick: mm('thick'),
  round: mm('round'),
  'warp.bend': bent('bend'),
  'warp.h': bent('h'),
  'warp.v': bent('v'),
  // Largura e altura mantêm a proporção do texto e da imagem; nas formas são livres.
  w: [(o, s) => objects.boxOf(o).w / s, (v, o, s) => grow(o, (v * s) / objects.boxOf(o).w, true), 0.05, 300],
  h: [(o, s) => objects.boxOf(o).h / s, (v, o, s) => grow(o, (v * s) / objects.boxOf(o).h, false), 0.05, 300],
};
const grow = (o, k, wide) => (o.t === 'shape' ? objects.scaled(o, wide ? k : 1.0000001, wide ? 1.0000001 : k) : objects.scaled(o, k, k));
const PIN = new Set(['size', 'align', 'stretch', 'font', 'w', 'h', 'rot', 'warp.style']); // crescem a partir do meio
const NAMES = {
  size: 'Tamanho do texto', leading: 'Entrelinha', track: 'Espaço entre letras', stretch: 'Largura das letras', rot: 'Girar', w: 'Largura', h: 'Altura',
  opacity: 'Opacidade', blend: 'Mesclagem', clip: 'Mostrar só dentro', color: 'Cor', color2: 'Cor', fill: 'Preenchimento', fillAngle: 'Direção do degradê',
  line: 'Contorno', line2: 'Contorno', lineColor: 'Cor do contorno', lineColor2: 'Cor do contorno', font: 'Fonte', bold: 'Negrito', italic: 'Itálico', caps: 'Maiúsculas',
  align: 'Alinhar texto', flipX: 'Espelhar', flipY: 'Virar', kind: 'Tipo de forma', cut: 'Fundo da imagem', guide: 'Referência', round: 'Cantos', sides: 'Pontas', depth: 'Miolo', thick: 'Grossura do traço', closed: 'Fechar desenho',
};
const nameOf = (key) => NAMES[key] ?? (key.startsWith('warp') ? 'Deformar' : key.startsWith('mask') ? 'Máscara' : 'Sombra');

/** Muda uma propriedade do objeto escolhido, ainda sem ir para o histórico. */
function put(key, value) {
  const op = host.chosen();
  if (!op) return;
  const field = FIELDS[key];
  const change = key.startsWith('mask.') ? { mask: { ...op.mask, [key.slice(5)]: value } } : field ? field[1](value, op, host.scale()) : key === 'warp.style' ? { warp: { ...op.warp, style: value } } : { [key]: value };
  host.change(PIN.has(key) ? objects.pinned(op, change) : { ...op, ...change });
}
const settle = (key) => host.settle(nameOf(key));

function read(el) {
  const key = el.dataset.ob;
  if (el.type === 'checkbox') return el.checked;
  if (!FIELDS[key]) return el.value;
  const v = Number(el.value.trim().replace(',', '.'));
  const [, , lo, hi] = FIELDS[key];
  return el.value.trim() && v >= lo && v <= hi ? v : null;
}

/* ---------- mostrar o objeto escolhido ---------- */

const titleOf = (op) => (op.t === 'text' ? op.text.trim().split('\n')[0] || 'Texto' : op.t === 'shape' ? (objects.SHAPES[op.kind] ?? 'Desenho') : op.name || 'Imagem');

export function sync() {
  const op = host.chosen();
  const s = host.scale();
  document.body.classList.toggle('ob', Boolean(op));
  $('obBox').hidden = !op;
  $('obHint').hidden = Boolean(op);
  const tool = host.tool();
  $('obHint').textContent =
    tool === 'mask' ? 'Escolha antes um texto, forma ou imagem em Camadas.' : tool === 'text' ? 'Toque na arte onde quer escrever.' : tool === 'shape' ? 'Arraste na arte para desenhar a forma.' : 'Toque em um texto, forma ou imagem para mexer nele.';
  for (const el of all('[data-obfor]')) el.hidden = !op || !el.dataset.obfor.split(' ').includes(op.t);
  if (!op) return;
  $('obName').textContent = titleOf(op);
  $('obFit').hidden = !host.outside();
  for (const el of all('[data-ob]')) {
    const key = el.dataset.ob;
    const value = FIELDS[key] ? FIELDS[key][0](op, s) : key === 'warp.style' ? op.warp.style : key.startsWith('mask.') ? op.mask?.[key.slice(5)] : op[key];
    if (el.type === 'checkbox') el.checked = Boolean(value);
    else if (document.activeElement !== el || el.type === 'range') el.value = FIELDS[key] && el.type !== 'range' ? fmt(value) : (value ?? '');
  }
  for (const out of all('[data-out]')) {
    const key = out.dataset.out;
    out.textContent = `${fmt(FIELDS[key][0](op, s))}${document.querySelector(`[type=range][data-ob="${key}"]`).dataset.unit}`;
  }
  for (const b of all('[data-flip]')) b.setAttribute('aria-pressed', Boolean(op[b.dataset.flip]));
  for (const b of all('[data-pick]')) {
    const [key, value] = b.dataset.pick.split(':');
    b.setAttribute('aria-pressed', op[key] === value);
  }
  // `path-open` é o desenho da caneta que não foi fechado.
  const kind = op.kind === 'path' && !op.closed ? 'path-open' : op.kind;
  for (const el of all('[data-shapes]')) el.hidden = !el.dataset.shapes.split(' ').includes(kind);
  $('obKind').parentElement.hidden = op.kind === 'path';
  $('maskOn').hidden = !op.mask;
  $('maskNew').hidden = Boolean(op.mask);
  for (const el of all('[data-when]')) {
    const [key, values] = el.dataset.when.split(':');
    el.hidden = key === 'warp' ? op.warp.style === 'none' : values ? !values.split(' ').includes(op[key]) : !op[key];
  }
  for (const b of all('[data-font]')) {
    b.textContent = op.font ?? '';
    b.style.fontFamily = `"${op.font}", sans-serif`;
  }
}

/* ---------- camadas da arte aberta ---------- */

const thumbs = new Map();
const icon = (name) => `<svg><use href="img/icones.svg#${name}"/></svg>`;

/** `rows` vem de baixo para cima: { id, op, on } para objetos, { ids, on } para retoques seguidos. */
export function drawInner(rows, base) {
  const now = host.chosenId();
  const row = (key, title, small, on, picture) => {
    const li = document.createElement('li');
    li.classList.toggle('off', !on);
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eye';
    if (key) {
      eye.dataset.innerEye = key;
      eye.innerHTML = icon(on ? 'eye' : 'eye-off');
      eye.setAttribute('aria-label', `Mostrar ${title}`);
      eye.setAttribute('aria-pressed', on);
    } else eye.disabled = true;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.inner = key ?? '';
    b.setAttribute('aria-pressed', key === now && Boolean(key));
    const img = document.createElement('img');
    img.alt = '';
    if (picture) img.src = picture;
    else img.style.visibility = 'hidden';
    const text = document.createElement('span');
    const name = document.createElement('b');
    name.textContent = title;
    const note = document.createElement('small');
    note.textContent = small;
    text.append(name, note);
    b.append(img, text);
    li.append(eye, b);
    return li;
  };
  const used = new Set();
  const list = rows.map((r) => {
    if (r.ids) return row(r.ids[0], r.ids.length > 1 ? `${r.ids.length} retoques` : 'Retoque', 'pincel, corte ou desfoque', r.on, null);
    used.add(r.id);
    if (!thumbs.has(r.id)) {
      try {
        thumbs.set(r.id, objects.thumb(r.op));
      } catch {
        thumbs.set(r.id, ''); // imagem ainda abrindo
      }
    }
    return row(r.id, titleOf(r.op), r.op.guide ? 'referência, não imprime' : `${objects.TYPES[r.op.t]}${objects.hasMask(r.op) ? ', com máscara' : ''}`, r.on, thumbs.get(r.id));
  });
  for (const id of thumbs.keys()) if (!used.has(id)) thumbs.delete(id);
  $('inner').replaceChildren(...list.reverse(), row(null, 'Fundo', base.blank ? 'transparente' : 'imagem original', true, base.url));
}

/* ---------- escolher fonte ---------- */

function drawFonts() {
  const now = host.chosen()?.font;
  const text = (host.chosen()?.text ?? '').trim().split('\n')[0].slice(0, 24);
  const row = (name) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.name = name;
    b.setAttribute('aria-pressed', name === now);
    const sample = document.createElement('b');
    sample.textContent = text || name;
    sample.style.fontFamily = `"${name}", sans-serif`;
    if (name === 'UnifrakturCook') sample.style.fontWeight = 700;
    const small = document.createElement('small');
    small.textContent = name;
    b.append(sample, small);
    return b;
  };
  const group = (title, names) => {
    const h = document.createElement('h3');
    h.textContent = title;
    return [h, ...names.map(row)];
  };
  const mine = fonts.mineList();
  $('fontList').replaceChildren(
    ...(mine.length ? group('Minhas fontes', mine) : []),
    ...Object.entries(fonts.GROUPS).flatMap(([title, list]) => group(title, list.map(([name]) => name))),
    ...(local.length ? group('No computador', local.map((f) => f.fullName).filter((n) => !mine.includes(n))) : []),
  );
}
let local = [];

async function useFont(name) {
  const found = local.find((f) => f.fullName === name);
  $('fontNote').textContent = '';
  try {
    if (found && !fonts.mineList().includes(name)) await fonts.addFont(await found.blob(), name);
  } catch {
    $('fontNote').textContent = 'Não consegui usar esta fonte.';
    return;
  }
  put('font', name);
  if (name === 'UnifrakturCook') put('bold', true);
  settle('font');
  $('fontPick').close();
}

/* ---------- início ---------- */

export function init(given) {
  host = given;
  const fill = (id, list) => $(id).append(...Object.entries(list).map(([value, text]) => new Option(text, value)));
  fill('shapeKind', objects.SHAPES);
  fill('obKind', objects.SHAPES);
  fill('blendMode', objects.BLENDS);
  fill('warpStyle', objects.STYLES);
  $('shapeKind').addEventListener('change', () => host.shapeKind($('shapeKind').value));
  for (const el of all('[data-ob]')) {
    const key = el.dataset.ob;
    const quick = el.type === 'range' || el.type === 'color';
    el.addEventListener('input', () => {
      if (!quick && !FIELDS[key]) return; // listas e caixas esperam o `change`
      const v = read(el);
      if (v !== null) put(key, v);
    });
    el.addEventListener('change', () => {
      const v = read(el);
      if (v !== null) put(key, v);
      settle(key);
      if (!quick) sync();
    });
    if (!quick && FIELDS[key]) {
      el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
      el.addEventListener('blur', sync);
    }
  }
  for (const b of all('[data-flip]')) {
    b.addEventListener('click', () => {
      put(b.dataset.flip, !host.chosen()[b.dataset.flip]);
      settle(b.dataset.flip);
    });
  }
  for (const b of all('[data-pick]')) {
    b.addEventListener('click', () => {
      const [key, value] = b.dataset.pick.split(':');
      put(key, value);
      settle(key);
    });
  }
  for (const b of all('[data-act]')) b.addEventListener('click', () => host.act(b.dataset.act));
  $('inner').addEventListener('click', (e) => {
    const { innerEye, inner } = e.target.closest('button')?.dataset ?? {};
    if (innerEye) host.toggle(innerEye);
    else if (inner) host.pickRow(inner);
  });
  for (const b of all('[data-font]')) {
    b.addEventListener('click', () => {
      $('fontNote').textContent = '';
      drawFonts();
      $('fontPick').showModal();
      $('fontList').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' });
    });
  }
  $('fontClose').addEventListener('click', () => $('fontPick').close());
  $('fontList').addEventListener('click', (e) => {
    const name = e.target.closest('button')?.dataset.name;
    if (name) useFont(name);
  });
  $('fontAdd').addEventListener('click', () => $('fontFile').click());
  $('fontFile').addEventListener('change', async () => {
    const bad = [];
    let last;
    for (const file of $('fontFile').files) {
      try {
        last = await fonts.addFont(file);
      } catch {
        bad.push(file.name);
      }
    }
    $('fontFile').value = '';
    if (last) await useFont(last);
    if (bad.length) $('fontNote').textContent = `Não consegui abrir ${bad.join(', ')}. Use TTF, OTF ou WOFF.`;
  });
  $('fontLocal').hidden = !('queryLocalFonts' in window) || matchMedia('(pointer: coarse)').matches;
  $('fontLocal').addEventListener('click', async () => {
    try {
      local = await window.queryLocalFonts();
      $('fontNote').textContent = local.length ? '' : 'O navegador não liberou as fontes do computador.';
    } catch {
      $('fontNote').textContent = 'O navegador não liberou as fontes do computador.';
    }
    drawFonts();
  });
}
