import * as core from './core.js';
import { UNTOUCHED, applyRecipe } from './auto.js';
import { finish, hasFinish } from './finish.js';
import * as formats from './formats.js';
import { openLens, setProblems } from './lens.js';
import { samples } from './samples.js';
import { openTee, refreshTee, teePicture } from './tee.js';
import * as artView from './artview.js';
import { applyOp, restore, setPainter, shifted, start as startStroke, weight } from './retouch.js';
import * as objects from './objects.js';
import * as objPanel from './objpanel.js';
import * as fonts from './fonts.js';
import { initShell, openGroup, openPanel, showPanels, syncShell } from './shell.js';
import { loadProject, saveProject } from './store.js';

const $ = (id) => document.getElementById(id);
const MAX_PIXELS = 16_000_000; // limite de canvas em celulares
const EMPTY_LENGTH = 30;
const uid = () => Math.random().toString(36).slice(2, 10);
const num = (text) => Number(String(text).trim().replace(',', '.'));
const fmt = (n, digits = 1) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits, useGrouping: false });

// `state` é JSON puro, o que torna desfazer e salvar simples.
// Os pixels ficam em `assets`, por id de arte.
// `sheetH` nulo é rolo: o comprimento acompanha as artes.
let state = { sheetW: 57, sheetH: null, gap: 0.5, fine: 0.5, mark: '#0057ff', rotate: true, auto: true, prepare: true, tee: { color: '#141414', size: 'M', chest: 53 }, samples: false, arts: [], pieces: [] };
const assets = new Map();
let selected = null; // id da peça
let zoom = 1;
let undo = [];
let redo = [];
let busy = false;

const artOf = (piece) => state.arts.find((a) => a.id === piece.art);
const current = () => state.pieces.find((p) => p.id === selected);
const boxOf = (p) => ({ x: p.x, y: p.y, ...core.footprint(artOf(p), p.rot) });
/** Peças de camadas visíveis: só elas aparecem na folha e nos arquivos. */
const shown = () => state.pieces.filter((p) => !artOf(p).hidden);
/** Até onde as artes vão, mesmo que passem da folha. */
const usedLength = () =>
  shown().length ? Math.max(...shown().map((p) => p.y + boxOf(p).h)) + state.gap : 0;
const sheetLength = () => state.sheetH ?? usedLength();

/** Maior largura com que uma arte cabe inteira na folha. */
const roomFor = (ratio) => {
  const w = state.sheetW - 2 * state.gap;
  return state.sheetH ? Math.min(w, (state.sheetH - 2 * state.gap) / ratio) : w;
};

/** Recado curto sobre a folha, para quem está olhando a arte. */
function pill(text = '') {
  $('pill').textContent = text;
  $('pill').hidden = !text;
}

function notice(text = '') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

/* ---------- imagens ---------- */

function toCanvas(source, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, w, h);
  return c;
}

/** Retoques ligados. Um "-" na frente do id marca o retoque escondido. */
const editsOf = (a) => (a.edits ?? []).filter((id) => id[0] !== '-' && (a.id === editing || !ops.get(id)?.guide)); // referência não imprime
const ops = new Map(); // id -> retoque; o estado guarda só os ids, para o histórico ficar leve

// `art.s` é a escala: pixels da imagem por cm impresso. Contorno, reforço e pontos
// soltos são medidos em mm, então dependem dela.
const settingsKey = (a) =>
  JSON.stringify([
    ...(editsOf(a).length ? [editsOf(a)] : []),
    ...(a.pad ? [a.pad] : []),
    a.bg, a.tol, a.holes, a.solid, a.cut, a.mode, a.black, a.white, a.sat, a.sharp, a.specks, a.thick, a.outline, a.outColor,
    a.knock && [a.knock, a.knockColor, a.knockTol], a.glow && [a.glow, a.glowColor],
    a.specks || a.thick || a.outline || a.glow ? [a.s, state.fine] : 0,
  ]);

/** Retícula e acabamentos têm medida física, então dependem também do tamanho impresso. */
const isTextured = (a) => Boolean(a.ht) || hasFinish(a);
const finalKey = (a) =>
  settingsKey(a) +
  (isTextured(a)
    ? JSON.stringify([a.ht, a.lpi, a.angle, a.shirt, a.ink, a.shape, a.w, a.frame, a.rough, a.wear, a.wearKind, a.wearSize, a.vent, a.ventOpen, a.ventGap, a.ventAngle])
    : '');

/** Recalcula a arte a partir do original, conforme os ajustes dela. */
function process(art) {
  const asset = assets.get(art.id);
  if (art.id === editing) return syncEdits(art, asset); // o resto é refeito ao voltar para a folha
  if (asset.key !== settingsKey(art)) correct(art, asset);
  if (asset.finalKey === finalKey(art)) return;
  const { base } = asset;
  asset.work = isTextured(art) ? applyTexture(art, base) : base;
  asset.finalKey = finalKey(art);
  const { width, height } = asset.work;
  const s = Math.min(1, 900 / Math.max(width, height));
  const thumb = toCanvas(asset.work, Math.max(1, Math.round(width * s)), Math.max(1, Math.round(height * s)));
  asset.url = thumb.toDataURL('image/png');
}

const pixels = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);

/** Recorta (ou alarga, se a caixa passar da borda) uma imagem para um canvas novo. */
function cropTo(img, box) {
  const canvas = document.createElement('canvas');
  canvas.width = box.w;
  canvas.height = box.h;
  canvas.getContext('2d', { willReadFrequently: true }).putImageData(img, -box.x, -box.y);
  return canvas;
}

const NO_PAD = { l: 0, t: 0, r: 0, b: 0 }; // espaço acrescentado em volta do original, em pixels
/** Área pronta da arte, nas medidas da imagem original. */
const cropInOriginal = (art) => {
  const { crop } = assets.get(art.id);
  const { l, t } = art.pad ?? NO_PAD;
  return { ...crop, x: crop.x - l, y: crop.y - t };
};
/** O original com fundo, cor vazada e cores já ajustados: é sobre isso que se retoca. */
function prepared(art, asset) {
  const { l, t, r, b } = art.pad ?? NO_PAD;
  const { width, height } = asset.original;
  const img = art.pad ? pixels(cropTo(pixels(asset.original), { x: -l, y: -t, w: width + l + r, h: height + t + b })) : pixels(asset.original);
  if (art.bg) core.removeFlatBackground(img, { tolerance: art.tol, holes: art.holes });
  asset.knocked = null;
  if (art.knock) asset.knocked = core.pickColor(img, { mode: art.knock, color: rgb(art.knockColor), tolerance: art.knockTol });
  core.adjustColor(img, art);
  return img;
}
const preparedKey = (a) => JSON.stringify([a.pad, a.bg, a.tol, a.holes, a.knock && [a.knock, a.knockColor, a.knockTol], a.black, a.white, a.sat, a.sharp]);

const UNDO_BYTES = matchMedia('(pointer: coarse)').matches ? 100e6 : 300e6;
/**
 * Deixa os pixels retocados iguais à lista de retoques da arte. Volta só até o ponto em que
 * a lista mudou e refaz dali em diante; sem como voltar, refaz tudo a partir do original.
 */
function syncEdits(art, asset) {
  const wanted = live && art.id === editing ? live.base : editsOf(art);
  const key = preparedKey(art);
  let { edit } = asset;
  let same = 0;
  if (edit) while (same < edit.done.length && edit.done[same].id === wanted[same]) same++;
  if (!edit || edit.key !== key || edit.done.slice(same).some((d) => !d.before)) {
    edit = asset.edit = { key, img: prepared(art, asset), done: [], canvas: null };
    same = 0;
  }
  let changed = same < edit.done.length || same < wanted.length;
  while (edit.done.length > same) restore(edit.img, edit.done.pop().before);
  for (const id of wanted.slice(same)) edit.done.push({ id, before: applyOp(edit.img, ops.get(id)) });
  trimUndo(edit);
  if (art.id === editing) {
    if (!edit.canvas) {
      edit.canvas = document.createElement('canvas');
      edit.canvas.width = edit.img.width;
      edit.canvas.height = edit.img.height;
      changed = true;
    }
    if (changed) edit.canvas.getContext('2d').putImageData(edit.img, 0, 0);
  }
  return edit.img;
}
/** Esquece os passos mais antigos quando eles ocupam memória demais. */
function trimUndo({ done }) {
  let bytes = 0;
  for (let i = done.length - 1; i >= 0; i--) {
    if (done[i].before && (bytes += weight(done[i].before)) > UNDO_BYTES && i < done.length - 1) done[i].before = null;
  }
}

/** Aplica os ajustes ao original, na ordem de um preparo manual, e corta as margens. */
function correct(art, asset) {
  let img;
  if (editsOf(art).length) {
    const edited = syncEdits(art, asset);
    img = new ImageData(edited.data.slice(), edited.width, edited.height);
  } else {
    asset.edit = null;
    img = prepared(art, asset);
  }
  const { width, height } = img;
  const mm = art.s / 10;
  if (art.solid) core.cleanAlpha(img, { mode: art.mode, cut: art.cut });
  if (art.specks) core.removeSpecks(img, art.specks * mm);
  const box = core.visibleBox(img);
  let crop = box ?? { x: 0, y: 0, w: width, h: height };
  let base;
  if (box && (art.thick || art.outline || art.glow)) {
    const pad = Math.ceil((art.outline + art.glow) * mm + (art.thick ? state.fine * mm : 0)) + 1;
    crop = { x: crop.x - pad, y: crop.y - pad, w: crop.w + 2 * pad, h: crop.h + 2 * pad };
    const wide = pixels(cropTo(img, crop));
    if (art.thick) core.thickenFine(wide, state.fine * mm);
    if (art.outline) core.addOutline(wide, art.outline * mm, rgb(art.outColor));
    if (art.glow) core.addGlow(wide, art.glow * mm, rgb(art.glowColor));
    const tight = core.visibleBox(wide);
    base = cropTo(wide, tight);
    crop = { x: crop.x + tight.x, y: crop.y + tight.y, w: tight.w, h: tight.h };
  } else base = cropTo(img, crop);
  Object.assign(asset, { key: settingsKey(art), finalKey: null, base, crop, blank: !box, report: null });
}

/** Leva a arte para 300 DPI no tamanho impresso e só então aplica acabamentos e pontos. */
function applyTexture(art, base) {
  const full = core.cmToPx(art.w);
  const s = Math.min(1, Math.sqrt(MAX_PIXELS / (full * full * art.ratio)));
  const w = Math.max(1, Math.floor(full * s));
  const canvas = toCanvas(base, w, Math.max(1, Math.round(w * art.ratio)));
  const g = canvas.getContext('2d');
  const img = g.getImageData(0, 0, canvas.width, canvas.height);
  const dpi = (w * 2.54) / art.w;
  if (hasFinish(art)) finish(img, { ...art, dpi });
  if (art.ht) core.halftone(img, {
    mode: art.ht,
    dpi,
    lpi: art.lpi,
    angle: art.angle,
    shirt: rgb(art.shirt),
    ink: art.ink,
    shape: art.shape,
  });
  g.putImageData(img, 0, 0);
  return canvas;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Muda ajustes da arte sem mudar a escala do desenho quando o recorte muda. */
function retouch(art, change) {
  const asset = assets.get(art.id);
  Object.assign(art, change);
  if (art.id === editing) return void syncEdits(art, asset);
  if (asset.key !== settingsKey(art)) {
    correct(art, asset);
    art.w = asset.base.width / art.s;
    art.ratio = asset.base.height / asset.base.width;
  }
  process(art);
}

/** Muda a largura impressa. O contorno e o brilho mantêm a medida em mm, sem crescer junto. */
function resize(art, w) {
  const asset = assets.get(art.id);
  const edge = (2 * (art.outline + art.glow)) / 10;
  const drawing = asset.base.width - edge * art.s;
  art.s = drawing / Math.max(0.2, w - edge);
  if (asset.key !== settingsKey(art)) correct(art, asset);
  art.w = w;
  art.ratio = asset.base.height / asset.base.width;
}

function isOpaque(canvas) {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return false;
  return true;
}

/** 300 DPI, ou o que couber na largura do filme. */
const defaultScale = (canvas) => Math.max(core.DPI / 2.54, canvas.width / (state.sheetW - 2 * state.gap));

function addArt(original, { name, w, qty = 1, prep = null, blob, fileDpi = null }) {
  const s = w ? original.width / w : defaultScale(original);
  const art = { id: uid(), name, s, w: 1, ratio: 1, fileDpi, edits: [], ...UNTOUCHED, ...prep?.settings, done: prep?.done ?? null, tuned: false };
  const border = core.borderColor(pixels(original));
  const asset = { original, blob, flat: Boolean(border && border.share > 0.85), opaque: isOpaque(original) };
  assets.set(art.id, asset);
  retouch(art, {});
  const room = roomFor(art.ratio);
  if (w || art.w > room) resize(art, w ?? room);
  process(art);
  state.arts.push(art);
  setCopies(art, qty);
  return art;
}

function setCopies(art, qty) {
  const mine = state.pieces.filter((p) => p.art === art.id);
  if (qty < mine.length) {
    const drop = new Set(mine.slice(qty).map((p) => p.id));
    state.pieces = state.pieces.filter((p) => !drop.has(p.id));
    if (drop.has(selected)) selected = mine[0]?.id ?? null;
  }
  for (let i = mine.length; i < qty; i++) {
    const y = usedLength() || state.gap;
    state.pieces.push({ id: uid(), art: art.id, x: state.gap, y, rot: 0 });
  }
}

async function addFiles(files) {
  const list = [...files];
  if (!list.length || busy) return;
  busy = true;
  notice('Preparando as artes…');
  pill('Preparando as artes…');
  const ready = [];
  const problems = [];
  for (const file of list) {
    try {
      const bmp = await createImageBitmap(file);
      const s = Math.min(1, Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
      if (s < 1) problems.push(`${file.name} é muito grande e foi reduzida.`);
      const canvas = toCanvas(bmp, Math.floor(bmp.width * s), Math.floor(bmp.height * s));
      ready.push({
        canvas,
        prep: state.prepare ? await prepare(canvas) : null,
        name: file.name.replace(/\.[^.]+$/, ''),
        blob: s === 1 ? file : undefined,
        fileDpi: core.readDpi(new Uint8Array(await file.slice(0, 65536).arrayBuffer())),
      });
      bmp.close();
    } catch {
      problems.push(`Não consegui abrir ${file.name}. Use PNG, JPG ou WebP.`);
    }
  }
  busy = false;
  if (ready.length) {
    commit(() => {
      if (state.samples) Object.assign(state, { samples: false, arts: [], pieces: [], auto: true });
      let last;
      for (const { canvas, ...info } of ready) last = addArt(canvas, info);
      selected = state.pieces.find((p) => p.art === last.id).id;
    }, ready.length > 1 ? `Abrir ${ready.length} artes` : 'Abrir arte');
  }
  pill();
  notice(problems.join(' '));
}

/* ---------- análise ---------- */

const worker = new Worker(new URL('./analyze-worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
worker.onmessage = ({ data: { id, result } }) => {
  waiting.get(id)?.(result);
  waiting.delete(id);
};

/** Espessura mínima em pixels, que depende do tamanho impresso. */
const minStroke = (art) => (state.fine / 10) * art.s;

function askWorker(message) {
  const id = uid();
  return new Promise((ok) => {
    waiting.set(id, ok);
    worker.postMessage({ id, ...message }, [message.img.data.buffer]);
  });
}

/** Escolhe os ajustes conforme a imagem original. */
const prepare = (canvas, scale = defaultScale(canvas)) =>
  askWorker({ task: 'suggest', img: pixels(canvas), options: { ppmm: scale / 10, fine: state.fine } });

function runAnalysis(art) {
  const { base } = assets.get(art.id); // antes da retícula, cujos pontos são finos de propósito
  const img = base.getContext('2d').getImageData(0, 0, base.width, base.height);
  return askWorker({ task: 'analyze', img, minPx: minStroke(art) });
}

const reportKey = (art) => `${settingsKey(art)}|${minStroke(art).toFixed(3)}`;
let analyzing = false;

/** Analisa, uma por vez, as artes que mudaram; a selecionada vem primeiro. */
async function analyzePending() {
  if (analyzing) return;
  analyzing = true;
  try {
    for (;;) {
      const stale = state.arts.filter((a) => a.id !== editing && assets.get(a.id).report?.key !== reportKey(a));
      const art = stale.find((a) => a.id === current()?.art) ?? stale[0];
      if (!art) return;
      const key = reportKey(art);
      const { semi, fine } = await runAnalysis(art);
      assets.get(art.id).report = { key, semi, fine };
      drawArts();
      drawArtPanel();
    }
  } finally {
    analyzing = false;
  }
}

/** A arte inteira virou pontos, e a cor da camiseta fica vazada. */
const vazada = (art) => art.ht === 'full' || art.ht === 'color';

const percent = (v) => (v < 0.01 ? 'menos de 1%' : `${Math.round(v * 100)}%`);

/** Itens da análise: [nível, título, explicação]. Níveis: ok, warn, bad, wait. */
function checksFor(art) {
  const asset = assets.get(art.id);
  if (asset.blank && art.scratch && !editsOf(art).length) return [['bad', 'Arte em branco', 'Abra a arte e escreva, desenhe formas, coloque imagens ou pinte.']];
  if (asset.blank) return [['bad', 'Nada sobrou da arte', 'Diminua a tolerância ou a limpeza.']];
  const { width, height } = asset.base;
  const dpi = core.effectiveDpi(width, art.w);
  const best = `${fmt((width * 2.54) / core.DPI)} × ${fmt((height * 2.54) / core.DPI)} cm`;
  const list = [
    dpi >= 250
      ? ['ok', `${dpi} DPI`, 'Boa resolução neste tamanho.']
      : dpi >= 150
        ? ['warn', `${dpi} DPI`, `Pode perder nitidez. Para chegar a 300 DPI, reduza a arte para ${best}.`]
        : ['bad', `${dpi} DPI`, `Vai sair borrada neste tamanho. Para chegar a 300 DPI, reduza a arte para ${best}.`],
    ['ok', `${fmt(art.w)} × ${fmt(art.w * art.ratio)} cm impressos`, `Arquivo com ${width} × ${height} pixels, já sem as margens vazias.${art.fileDpi ? ` O DPI gravado nele é ${art.fileDpi}.` : ''}`],
    vazada(art)
      ? ['ok', 'Fundo vazado pelo halftone', 'O que tem a cor da camiseta não será impresso.']
      : asset.flat && !art.bg
      ? ['bad', 'Fundo liso', 'O fundo seria impresso junto. Marque "Remover fundo liso".']
      : asset.opaque && !art.bg
        ? ['warn', 'Sem transparência', 'A imagem inteira será impressa, como um retângulo.']
        : ['ok', 'Fundo transparente', 'Só a arte será impressa.'],
  ];
  const { report } = asset;
  if (report?.key !== reportKey(art)) return [...list, ['wait', 'Analisando detalhes…', '']];
  list.push(
    art.ht
      ? ['ok', 'Halftone aplicado', `Pontos sólidos de ${fmt(art.lpi)} LPI, sem semitransparência.`]
      : report.semi > 0.002
      ? [report.semi > 0.05 ? 'bad' : 'warn', `Semitransparência em ${percent(report.semi)} da arte`, 'Sombras e degradês podem sair com branco aparente.']
      : ['ok', 'Sem semitransparência', 'Não há sombras nem degradês transparentes.'],
    report.fine > 0.001
      ? [report.fine > 0.05 ? 'bad' : 'warn', `Detalhes finos em ${percent(report.fine)} da arte`, `Há traços com menos de ${fmt(state.fine, 2)} mm, que podem não fixar.`]
      : ['ok', 'Sem detalhes finos demais', `Os traços têm pelo menos ${fmt(state.fine, 2)} mm.`],
  );
  return list;
}

const worst = (list) => ['bad', 'warn', 'wait'].find((level) => list.some((c) => c[0] === level)) ?? 'ok';

/* ---------- histórico e gravação ---------- */

/** Guarda o estado anterior com o nome do que foi feito, que é a linha do painel Histórico. */
function remember(before, label) {
  undo.push({ state: before, label });
  if (undo.length > 60) undo.shift();
  redo = [];
}

function commit(change, label = 'Ajuste') {
  settleLive();
  remember(JSON.stringify(state), label);
  change();
  refresh();
}

/** Anda no histórico: negativo desfaz, positivo refaz. */
function travel(steps) {
  if (steps === -1 && artView.undoPoint()) return;
  artView.finishPen();
  artView.interrupt();
  settleLive();
  const [from, to] = steps < 0 ? [undo, redo] : [redo, undo];
  if (!from.length) return;
  for (let i = Math.abs(steps); i && from.length; i--) {
    const step = from.pop();
    to.push({ state: JSON.stringify(state), label: step.label });
    state = JSON.parse(step.state);
  }
  if (editing && !state.arts.some((a) => a.id === editing)) closeArt();
  keepChosen();
  state.arts.forEach(settle);
  refresh();
}
/** Atualiza uma arte vinda do histórico ou do salvamento. O corte pode mudar o tamanho dela. */
function settle(art) {
  if (assets.get(art.id).key !== settingsKey(art) && art.s) retouch(art, {});
  else process(art);
}

/** Nome do ajuste como está escrito na tela. */
const labelOf = (id) => {
  const words = [...$(id).closest('label').childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent);
  return words.join(' ').replace(/\s+/g, ' ').replace(/ \((cm|mm)\)| de até| em\s*$/g, '').trim();
};

let saveTimer;
let saving = Promise.resolve();

/** Grava uma cópia do momento, uma gravação por vez, para nunca misturar versões. */
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const copy = JSON.parse(JSON.stringify(state));
  saving = saving.then(async () => {
    const arts = [];
    for (const { id } of copy.arts) {
      const asset = assets.get(id);
      asset.blob ??= await new Promise((ok) => asset.original.toBlob(ok));
      arts.push({ id, blob: asset.blob, flat: asset.flat, opaque: asset.opaque });
    }
    const used = new Set(copy.arts.flatMap((a) => (a.edits ?? []).map((id) => id.replace('-', ''))));
    const mine = [...ops].filter(([id]) => used.has(id));
    const pictures = [];
    for (const src of new Set(mine.map(([, op]) => op.src).filter(Boolean))) {
      const m = objects.media.get(src);
      m.blob ??= await new Promise((ok) => m.canvas.toBlob(ok));
      pictures.push([src, m.blob]);
    }
    await saveProject({ state: copy, arts, ops: mine, pictures });
  });
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

// No celular, o navegador pode fechar a página assim que ela sai da tela.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  if (editing) artView.finishPen();
  settleLive();
  if (saveTimer) saveNow();
});

/* ---------- desenho da tela ---------- */

function arrange() {
  if (!state.auto) return;
  const items = shown().map((p) => ({ id: p.id, ...core.footprint(artOf(p), 0) }));
  const lay = (rotate) => core.pack(items, state.sheetW, state.gap, rotate);
  const fits = ({ placed, tooBig }) =>
    !tooBig.length && items.every((it) => placed.get(it.id).y + (placed.get(it.id).rot ? it.w : it.h) <= state.sheetH - state.gap + 0.001);
  // Em folha fixa não há filme a economizar: só gira se, em pé, não couber.
  const upright = state.sheetH ? lay(false) : null;
  const { placed, tooBig } = upright && fits(upright) ? upright : lay(state.rotate);
  for (const p of shown()) Object.assign(p, placed.get(p.id));
  let y = Math.max(0, ...state.pieces.filter((p) => placed.has(p.id)).map((p) => p.y + boxOf(p).h));
  for (const id of tooBig) {
    const p = state.pieces.find((q) => q.id === id);
    Object.assign(p, { x: state.gap, y: y + state.gap, rot: 0 });
    y = p.y + boxOf(p).h;
  }
}

function findProblems() {
  const pieces = shown();
  const boxes = pieces.map(boxOf);
  const clash = new Set();
  let outside = false;
  boxes.forEach((a, i) => {
    if (a.x < -0.01 || a.y < -0.01 || a.x + a.w > state.sheetW + 0.01 || (state.sheetH && a.y + a.h > state.sheetH + 0.01)) {
      clash.add(pieces[i].id);
      outside = true;
    }
    for (let j = i + 1; j < boxes.length; j++) {
      if (core.overlaps(a, boxes[j])) clash.add(pieces[i].id).add(pieces[j].id);
    }
  });
  return { clash, outside };
}

function refresh() {
  arrange();
  if (!current()) selected = null;
  followSelection();
  state.arts.forEach(process);
  draw();
  analyzePending();
  saveSoon();
}

function setIfIdle(id, value) {
  if (document.activeElement !== $(id)) $(id).value = value;
}

function draw() {
  followSelection();
  pill();
  drawSheet();
  drawArts();
  drawArtPanel();
  refreshTee();
  setIfIdle('sheetW', fmt(state.sheetW));
  setIfIdle('sheetH', state.sheetH ? fmt(state.sheetH) : '');
  $('preset').value = presetOf();
  $('flip').disabled = !state.sheetH;
  setIfIdle('gap', fmt(state.gap, 2));
  setIfIdle('fine', fmt(state.fine, 2));
  $('rotate').checked = state.rotate;
  $('autoOn').checked = state.prepare;
  $('sampleNote').hidden = !state.samples;
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
  $('save').disabled = busy || !shown().length;
  $('pack').disabled = !shown().length;
  $('autoPack').checked = state.auto;
  const art = selectedArt();
  for (const b of document.querySelectorAll('[data-needs]')) b.disabled = !art || (b.dataset.needs === 'seen' && Boolean(art.hidden));
  drawHistory();
  if (editing) {
    artView.draw();
    drawInner();
  }
  objPanel.sync();
  syncShell();
}

function drawHistory() {
  const steps = [...undo.map((s) => s.label), ...redo.map((s) => s.label).reverse()];
  const now = undo.length;
  $('history').replaceChildren(
    ...['Início', ...steps].map((label, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.step = i - now;
      if (i === now) b.setAttribute('aria-current', 'step');
      b.classList.toggle('undone', i > now);
      li.append(b);
      return li;
    }),
  );
  $('history').querySelector('[aria-current]').scrollIntoView({ block: 'nearest' });
}
$('history').addEventListener('click', (e) => {
  const by = Number(e.target.closest('button')?.dataset.step);
  if (by) travel(by);
});

/** Cor da camiseta para a qual a arte foi preparada, ou null se tanto faz. */
function groundOf(art) {
  if (vazada(art)) return art.shirt;
  if (art.knock === 'drop' && isGround(art.knockColor)) return art.knockColor;
  if (!art.bg) return null;
  const asset = assets.get(art.id);
  asset.ground ??= toHex(core.borderColor(pixels(asset.original))?.color ?? [255, 255, 255]);
  return Math.max(...rgb(asset.ground)) < 80 ? asset.ground : null;
}

/** No automático, mostra a folha na cor da camiseta. No xadrez, uma arte vazada parece estragada. */
function sheetGround() {
  const v = $('shirt').value;
  if (v !== 'auto') return v;
  const first = current() ? [artOf(current())] : state.arts.filter((a) => !a.hidden);
  return first.map(groundOf).find(Boolean) ?? 'none';
}

function paintGround() {
  const v = sheetGround();
  $('sheet').classList.toggle('none', v === 'none');
  $('sheet').style.background = v === 'none' ? '' : v;
  $('groundChip').style.setProperty('--dye', v === 'none' ? 'transparent' : v);
}

function drawSheet() {
  const { clash, outside } = findProblems();
  const length = sheetLength();
  const H = length || EMPTY_LENGTH;
  const W = state.sheetW;
  const sheet = $('sheet');
  const hadFocus = sheet.contains(document.activeElement);
  sheet.style.aspectRatio = `${W} / ${H}`;
  sheet.replaceChildren(
    ...shown().map((p) => {
      const art = artOf(p);
      const box = boxOf(p);
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `piece${p.id === selected ? ' on' : ''}${clash.has(p.id) ? ' clash' : ''}`;
      el.dataset.id = p.id;
      el.setAttribute('aria-label', `${art.name}, ${fmt(box.w)} por ${fmt(box.h)} cm`);
      el.setAttribute('aria-pressed', p.id === selected);
      Object.assign(el.style, {
        left: `${(box.x / W) * 100}%`,
        top: `${(box.y / H) * 100}%`,
        width: `${(box.w / W) * 100}%`,
        height: `${(box.h / H) * 100}%`,
      });
      const img = document.createElement('img');
      img.src = sharpUrl(art);
      img.alt = '';
      img.draggable = false;
      Object.assign(img.style, {
        width: `${(art.w / box.w) * 100}%`,
        height: `${((art.w * art.ratio) / box.h) * 100}%`,
        transform: `translate(-50%, -50%) rotate(${p.rot}deg)`,
      });
      el.append(img);
      if (p.id === selected) {
        for (const corner of ['tl', 'tr', 'bl', 'br']) {
          const grip = document.createElement('span');
          grip.className = `grip ${corner}`;
          grip.dataset.corner = corner;
          el.append(grip);
        }
      }
      return el;
    }),
  );
  if (!state.pieces.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Abra suas artes para montar a folha.';
    sheet.append(p);
  }
  if (hadFocus && selected) sheet.querySelector('.on')?.focus({ preventScroll: true });

  paintGround();
  fitView();
  sharpenSoon();
  $('size').textContent = `${fmt(W)} × ${fmt(length)} cm`;
  const area = shown().reduce((sum, p) => sum + boxOf(p).w * boxOf(p).h, 0);
  $('usage').textContent = outside
    ? 'Há arte que não cabe na folha'
    : clash.size
      ? 'Há artes sobrepostas'
      : length
        ? `${Math.round((area / (W * length)) * 100)}% da folha ocupada`
        : 'Folha vazia';
}

/** Opção da lista que corresponde à folha atual, em pé ou deitada. */
function presetOf() {
  const { sheetW: w, sheetH: h } = state;
  const names = h ? [`${w}x${h}`, `${h}x${w}`] : [`${w}x`];
  return [...$('preset').options].find((o) => names.includes(o.value))?.value ?? 'custom';
}

/** A folha aparece inteira; um rolo comprido demais mantém uma largura boa de ver. */
function fitView() {
  const view = $('view');
  if (!view.clientWidth) return;
  const length = state.sheetH ?? (usedLength() || EMPTY_LENGTH);
  const fit = ((view.clientHeight - 2 * MARGIN - UNDER) * state.sheetW) / length;
  const least = Math.min(state.sheetH ? 120 : 480, view.clientWidth - 2 * MARGIN);
  $('film').style.setProperty('--fit', `${Math.max(least, Math.min(fit, view.clientWidth - 2 * MARGIN))}px`);
  drawRulers();
}
const PHONE = matchMedia('(max-width: 760px)').matches;
const MARGIN = PHONE ? 12 : 28; // igual ao espaço em volta de .film
const UNDER = PHONE ? 0 : 36; // sobra embaixo para a barra flutuante
new ResizeObserver(fitView).observe($('view'));

/** Réguas em cm presas às bordas da área, com o zero no canto da folha. */
function drawRulers() {
  let sheet = $('sheet').getBoundingClientRect();
  let px = sheet.width / state.sheetW;
  if (editing) {
    // Na arte aberta, a régua mede o tamanho impresso dela.
    sheet = artView.place();
    px = sheet.zoom * state.arts.find((a) => a.id === editing).s;
  }
  if (!px) return;
  const step = [1, 2, 5, 10, 20, 50].find((s) => s * px >= 42) ?? 100;
  const minor = [0.1, 0.5, 1, 5, 10].find((s) => s * px >= 5) ?? 20;
  for (const id of ['rulerX', 'rulerY']) {
    const el = $(id);
    const box = el.getBoundingClientRect();
    const across = id === 'rulerX';
    const ratio = window.devicePixelRatio || 1;
    el.width = Math.round(box.width * ratio);
    el.height = Math.round(box.height * ratio);
    const g = el.getContext('2d');
    g.scale(ratio, ratio);
    if (!across) g.transform(0, 1, 1, 0, 0, 0); // desenha as duas como se fossem horizontais
    const zero = across ? sheet.left - box.left : sheet.top - box.top;
    const size = across ? box.width : box.height;
    const depth = across ? box.height : box.width;
    g.fillStyle = '#9a9a9a';
    for (let i = Math.floor(-zero / px / minor); i * minor * px + zero < size; i++) {
      const cm = i * minor;
      const long = Math.abs(cm / step - Math.round(cm / step)) < 0.001;
      g.fillRect(Math.round(zero + cm * px), depth - (long ? depth : 4), 1, long ? depth : 4);
    }
    g.fillStyle = '#c4c4c4';
    g.font = "10px 'Source Sans 3', sans-serif";
    for (let i = Math.floor(-zero / px / step); i * step * px + zero < size; i++) {
      const at = Math.round(zero + i * step * px);
      if (across) g.fillText(Math.abs(i * step), at + 3, 9);
      else {
        // Na vertical, o número sobe ao lado do traço.
        g.save();
        g.transform(0, 1, 1, 0, 0, 0);
        g.translate(9, at + 3);
        g.rotate(-Math.PI / 2);
        g.textAlign = 'right';
        g.fillText(Math.abs(i * step), 0, 0);
        g.restore();
      }
    }
  }
}
$('view').addEventListener('scroll', drawRulers, { passive: true });

function drawArts() {
  $('arts').replaceChildren(
    // A camada de cima da folha fica no topo da lista.
    ...[...state.arts].reverse().map((art) => {
      const qty = state.pieces.filter((p) => p.art === art.id).length;
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.art = art.id;
      b.setAttribute('aria-pressed', current()?.art === art.id);
      const img = document.createElement('img');
      img.src = assets.get(art.id).url;
      img.alt = '';
      const text = document.createElement('span');
      const name = document.createElement('b');
      name.textContent = art.name;
      const size = document.createElement('small');
      const level = worst(checksFor(art));
      size.textContent = `${fmt(art.w)} × ${fmt(art.w * art.ratio)} cm${{ bad: ', com problema', warn: ', confira' }[level] ?? ''}`;
      size.classList.toggle('low', level === 'bad');
      text.append(name, size);
      const count = document.createElement('span');
      count.textContent = `${qty}×`;
      b.append(img, text, count);
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'eye';
      eye.dataset.eye = art.id;
      eye.innerHTML = `<svg><use href="img/icones.svg#${art.hidden ? 'eye-off' : 'eye'}"/></svg>`;
      eye.title = art.hidden ? 'Mostrar camada' : 'Ocultar camada. Ela não sai no arquivo.';
      eye.setAttribute('aria-label', `Mostrar ${art.name}`);
      eye.setAttribute('aria-pressed', !art.hidden);
      li.classList.toggle('off', Boolean(art.hidden));
      li.append(eye, b);
      return li;
    }),
  );
}

const SLIDERS = ['specks', 'black', 'white', 'sat', 'sharp', 'outline', 'knockTol', 'glow', 'rough', 'wear', 'ventOpen', 'ventGap', 'ventAngle'];
const CHOICES = ['knock', 'knockColor', 'glowColor', 'frame', 'wearKind', 'wearSize', 'vent'];
const showValue = (el) => {
  document.querySelector(`output[for="${el.id}"]`).textContent = `${fmt(Number(el.value))}${el.dataset.unit ?? ''}`;
};

const toHex = (color) => `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;

/** Lista dos retoques, do mais novo para o mais antigo. Cada um pode ser escondido ou apagado. */
function drawEdits(art) {
  const list = (art.edits ?? []).filter((id) => !objects.isObject(ops.get(id.replace('-', '')))).reverse();
  $('noEdits').hidden = list.length > 0;
  $('editsClear').hidden = !list.length;
  $('edits').replaceChildren(
    ...list.map((entry) => {
      const id = entry.replace('-', '');
      const op = ops.get(id);
      const on = entry === id;
      const li = document.createElement('li');
      li.classList.toggle('off', !on);
      const name = document.createElement('span');
      name.textContent = op.label ?? artView.LABELS[op.t];
      const button = (kind, icon, label) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'icon';
        b.dataset[kind] = id;
        b.title = label;
        b.setAttribute('aria-label', `${label}: ${name.textContent}`);
        b.innerHTML = `<svg><use href="img/icones.svg#${icon}"/></svg>`;
        return b;
      };
      li.append(button('editEye', on ? 'eye' : 'eye-off', on ? 'Esconder retoque' : 'Mostrar retoque'), name, button('editDrop', 'trash-2', 'Apagar retoque'));
      return li;
    }),
  );
}

/** Cores da própria arte, para não ter de adivinhar qual tirar. */
function drawPalette(art, asset) {
  if (!art.knock) return;
  asset.palette ??= core.palette(pixels(asset.original)).map(toHex);
  $('palette').replaceChildren(
    ...asset.palette.map((color) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dye';
      b.dataset.color = color;
      b.style.setProperty('--dye', color);
      b.setAttribute('aria-label', `Usar a cor ${color}`);
      b.setAttribute('aria-pressed', art.knockColor === color);
      return b;
    }),
  );
  const { knocked } = asset;
  $('knockNote').classList.toggle('low', knocked < 0.001);
  $('knockNote').textContent =
    knocked < 0.001
      ? 'Nada mudou: a arte não tem esta cor. Pegue a cor na arte ou aumente a tolerância.'
      : art.knock === 'drop'
        ? `Saiu ${percent(knocked)} da arte.`
        : `Ficou só ${percent(knocked)} da arte.`;
}

function drawArtPanel() {
  const piece = current();
  for (const el of document.querySelectorAll('[data-art]:not(button)')) el.hidden = !piece;
  $('taskbar').hidden = !piece || Boolean(editing);
  for (const el of document.querySelectorAll('.noArt')) el.hidden = Boolean(piece);
  if (!piece) return;
  const art = artOf(piece);
  const asset = assets.get(art.id);
  $('artName').textContent = art.name;
  setIfIdle('artW', fmt(art.w));
  setIfIdle('artH', fmt(art.w * art.ratio));
  setIfIdle('artQty', state.pieces.filter((p) => p.art === art.id).length);
  $('bgOn').checked = art.bg;
  $('bgMore').hidden = !art.bg;
  $('bgTol').value = art.tol;
  $('bgHoles').checked = art.holes;
  $('solid').checked = art.solid;
  $('solidMore').hidden = !art.solid;
  $('cut').value = art.cut ?? 128;
  $('mode').value = art.mode ?? 'medium';
  for (const id of SLIDERS) {
    $(id).value = art[id];
    showValue($(id));
  }
  for (const id of CHOICES) $(id).value = art[id];
  $('knockMore').hidden = !art.knock;
  $('wearMore').hidden = !art.wear;
  $('ventMore').hidden = !art.vent;
  $('thick').checked = art.thick;
  $('outColor').value = art.outColor;
  $('shape').value = art.shape;
  $('recipe').value = art.recipe ?? 'auto';
  const used = {
    clean: art.bg || art.specks,
    knock: art.knock,
    color: art.black || art.white < 255 || art.sat || art.sharp,
    edge: art.thick || art.outline || art.glow,
    wear: art.frame || art.rough || art.wear,
    vent: art.vent,
    edits: editsOf(art).some((id) => !objects.isObject(ops.get(id))),
    solid: art.solid,
    ht: art.ht,
  };
  for (const el of document.querySelectorAll('.group')) el.classList.toggle('used', Boolean(used[el.dataset.group]));
  drawPalette(art, asset);
  drawEdits(art);
  $('toAll').hidden = state.arts.length < 2;
  $('ht').value = art.ht;
  $('htMore').hidden = !art.ht;
  $('shirtBox').hidden = $('inkBox').hidden = !vazada(art);
  $('pureHint').hidden = art.ht !== 'color';
  setIfIdle('lpi', art.lpi);
  setIfIdle('angle', fmt(art.angle));
  $('htShirt').value = art.shirt;
  $('ink').value = art.ink;

  $('autoText').textContent =
    (!art.done
      ? 'Arte sem preparo automático.'
      : art.done.length
        ? `Preparo automático: ${art.done.join(' ')}`
        : 'Preparo automático: a arte já estava pronta, nada mudou.') + (art.tuned ? ' Depois disso, você ajustou à mão.' : '');
  $('checks').replaceChildren(
    ...checksFor(art).map(([level, title, text]) => {
      const li = document.createElement('li');
      li.className = level;
      li.innerHTML = ICONS[level];
      const box = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = title;
      const small = document.createElement('small');
      small.textContent = text;
      box.append(b, small);
      if (/^(Detalhes finos em|Semitransparência em)/.test(title)) {
        const see = document.createElement('button');
        see.type = 'button';
        see.textContent = 'Ver onde';
        see.addEventListener('click', () => inspect('problems'));
        box.append(see);
      }
      li.append(box);
      return li;
    }),
  );
  $('fitSheet').hidden = !(art.w > roomFor(art.ratio) + 0.05);
  $('fit300').textContent = `Reduzir para 300 DPI (${fmt((asset.base.width * 2.54) / core.DPI)} cm de largura)`;
  $('fit300').hidden = core.effectiveDpi(asset.base.width, art.w) >= 250;
}

const ICONS = {
  ok: '<svg viewBox="0 0 22 22" role="img" aria-label="Certo"><circle cx="11" cy="11" r="11" fill="#0b7d3e"/><path d="m6 11.5 3.5 3.5L16 8" fill="none" stroke="#fff" stroke-width="2.4"/></svg>',
  warn: '<svg viewBox="0 0 22 22" role="img" aria-label="Atenção"><path d="M11 1 22 21H0z" fill="#ffe100" stroke="#101719"/><path d="M11 8v6m0 2v2.4" stroke="#101719" stroke-width="2.4"/></svg>',
  bad: '<svg viewBox="0 0 22 22" role="img" aria-label="Problema"><circle cx="11" cy="11" r="11" fill="#c4001f"/><path d="m7 7 8 8m0-8-8 8" stroke="#fff" stroke-width="2.4"/></svg>',
  wait: '<svg viewBox="0 0 22 22" role="img" aria-label="Analisando"><circle cx="11" cy="11" r="9" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 4"/></svg>',
};

/* ---------- lente ---------- */

function marks(map, kind, color, { width, height }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const img = g.createImageData(width, height);
  for (let p = 0, i = 0; p < map.length; p++, i += 4) if (map[p] === kind) img.data.set([...color, 255], i);
  g.putImageData(img, 0, 0);
  return canvas;
}

let lensMap = null; // { map, base, halftone }

const problemLayers = () => ({
  fine: marks(lensMap.map, core.FINE, [255, 0, 51], lensMap.base),
  semi: marks(lensMap.map, lensMap.halftone ? -1 : core.SEMI, rgb(state.mark), lensMap.base),
});

async function inspect(view) {
  const art = artOf(current());
  const { work, base, original } = assets.get(art.id);
  const crop = cropInOriginal(art);
  $('inspect').disabled = true;
  const { map, semi, fine } = await runAnalysis(art);
  $('inspect').disabled = false;
  lensMap = { map, base, halftone: Boolean(art.ht) };
  $('markColor').value = state.mark;
  openLens({ after: work, before: original, crop, scale: work.width / base.width, problems: problemLayers() }, art.name, view, { fine: fine > 0.001, semi: semi > 0.002 && !art.ht, mm: fmt(state.fine, 2) });
}
$('inspect').addEventListener('click', () => inspect('compare'));
$('markColor').addEventListener('change', () => {
  state.mark = $('markColor').value;
  setProblems(problemLayers());
  saveSoon();
});

/* ---------- camiseta ---------- */

const alike = (a, b) => Math.max(...rgb(a).map((c, k) => Math.abs(c - rgb(b)[k]))) < 48;
/** Cor que costuma ser da camiseta: bem escura ou bem clara. */
const isGround = (hex) => Math.max(...rgb(hex)) < 80 || Math.min(...rgb(hex)) > 200;
const selectedArt = () => (current() ? artOf(current()) : null);
const teeApi = {
  art: selectedArt,
  look: () => state.tee,
  work: (art) => assets.get(art.id).work,
  key: (art) => `${art.id}|${assets.get(art.id).finalKey}`,
  setLook: (change) => commit(() => Object.assign(state.tee, change), 'Camiseta'),
  setWidth: (w) => commit(() => resize(selectedArt(), w), 'Largura'),
  place: (at) => commit(() => (selectedArt().tee = at), 'Mover na camiseta'),
  applyRecipe: useRecipe,
  // A cor que a retícula ou a cor vazada tiram pode seguir a da camiseta mostrada.
  // Tons quase iguais, como preto e quase preto, não contam como cor diferente.
  canMatch: (art, color) => (vazada(art) && !alike(art.shirt, color)) || (art.knock === 'drop' && isGround(art.knockColor) && !alike(art.knockColor, color)),
  match: (color) =>
    commit(() => {
      const art = selectedArt();
      retouch(art, { ...(vazada(art) && { shirt: color }), ...(art.knock === 'drop' && { knockColor: color }), tuned: true });
    }, 'Vazar cor da camiseta'),
};
$('wearIt').addEventListener('click', () => openTee(teeApi));
$('teeSave').addEventListener('click', async () => deliver(await teePicture(), `${selectedArt().name.replace(/[\\/:*?"<>|]/g, '-')}-camiseta.jpg`));

/* ---------- arrastar e teclado ---------- */

function moveTo(piece, x, y) {
  const box = boxOf(piece);
  piece.x = Math.max(0, Math.min(x, Math.max(0, state.sheetW - box.w)));
  piece.y = Math.max(0, y);
}

/** Redimensiona pela alça, mantendo parado o canto oposto. Vale para todas as cópias. */
function dragCorner(e, el, corner) {
  const piece = state.pieces.find((p) => p.id === el.dataset.id);
  const art = artOf(piece);
  const cm = state.sheetW / $('sheet').getBoundingClientRect().width;
  const box = boxOf(piece);
  const [sx, sy] = [corner[1] === 'r' ? 1 : -1, corner[0] === 'b' ? 1 : -1];
  const diagonal = Math.hypot(box.w, box.h);
  const start = { x: e.clientX, y: e.clientY };
  let k = 1;
  const tip = document.createElement('span');
  tip.className = 'tip';
  el.setPointerCapture(e.pointerId);
  const place = () => ({
    x: sx > 0 ? box.x : box.x + box.w * (1 - k),
    y: sy > 0 ? box.y : box.y + box.h * (1 - k),
  });
  const move = (ev) => {
    const along = ((ev.clientX - start.x) * sx * box.w + (ev.clientY - start.y) * sy * box.h) / diagonal;
    k = Math.max(0.5 / art.w, Math.min(200 / art.w, 1 + (along * cm) / diagonal));
    const at = place();
    Object.assign(el.style, { left: `${at.x / cm}px`, top: `${at.y / cm}px`, width: `${(box.w * k) / cm}px`, height: `${(box.h * k) / cm}px` });
    tip.textContent = `${fmt(art.w * k)} × ${fmt(art.w * k * art.ratio)} cm`;
    el.append(tip);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      if (Math.abs(k - 1) < 0.004) return draw();
      const at = place();
      commit(() => {
        resize(art, Math.round(art.w * k * 10) / 10);
        // Com o encaixe ligado, a folha se reorganiza; sem ele, a arte fica onde está.
        if (!state.auto) moveTo(piece, at.x, at.y);
      }, 'Redimensionar');
    },
    { once: true },
  );
}

$('sheet').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.piece');
  if (!el || e.button) return;
  if (picking || panTool() || tool === 'zoom') return;
  if (e.target.dataset.corner) return dragCorner(e, el, e.target.dataset.corner);
  // No toque, o primeiro toque seleciona, para a folha continuar rolando com o dedo.
  if (e.pointerType !== 'mouse' && el.dataset.id !== selected) return;
  const piece = state.pieces.find((p) => p.id === el.dataset.id);
  const rect = $('sheet').getBoundingClientRect();
  const cm = state.sheetW / rect.width;
  const start = { x: e.clientX, y: e.clientY, px: piece.x, py: piece.y, before: JSON.stringify(state) };
  let moved = false;
  el.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = ev.clientX - start.x;
    const dy = ev.clientY - start.y;
    if (pinch || (!moved && Math.hypot(dx, dy) < 5)) return;
    moved = true;
    moveTo(piece, start.px + dx * cm, start.py + dy * cm);
    el.style.left = `${(piece.x * 100) / state.sheetW}%`;
    el.style.top = `${piece.y / cm}px`;
  };
  const end = () => {
    el.removeEventListener('pointermove', move);
    if (!moved) return;
    remember(start.before, 'Mover');
    state.auto = false;
    selected = piece.id;
    refresh();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', end, { once: true });
});

$('sheet').addEventListener('click', (e) => {
  const id = e.target.closest('.piece')?.dataset.id ?? null;
  if (tool === 'zoom') return;
  if (panTool() || (!id && panned)) return (panned = false); // só moveu a folha: a escolha continua
  if (id === selected) return;
  selected = id;
  draw();
});

$('sheet').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!current()) return;
  if (step) {
    e.preventDefault();
    const by = e.shiftKey ? 1 : 0.1;
    commit(() => {
      state.auto = false;
      moveTo(current(), current().x + step[0] * by, current().y + step[1] * by);
    }, 'Mover');
  }
});

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.matches('input:not([type=checkbox], [type=range], [type=color]), textarea') || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  travel(e.shiftKey ? 1 : -1);
});

/* ---------- controles ---------- */

function removeSelected() {
  commit(() => {
    const { art } = current();
    state.pieces = state.pieces.filter((p) => p.id !== selected);
    selected = null;
    if (!state.pieces.some((p) => p.art === art)) state.arts = state.arts.filter((a) => a.id !== art);
  }, 'Excluir');
}

/** Liga um campo de número: aplica ao sair dele ou no Enter, e rejeita valor inválido. */
function numberField(id, min, max, apply, integer = false, whenEmpty = null) {
  const el = $(id);
  let typed = false;
  el.addEventListener('input', () => (typed = true));
  el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
  el.addEventListener('blur', () => {
    if (!typed) return;
    typed = false;
    const v = num(el.value);
    if (!el.value.trim() && whenEmpty) {
      notice();
      commit(whenEmpty, labelOf(id));
    } else if (el.value.trim() && v >= min && v <= max && (!integer || Number.isInteger(v))) {
      notice();
      commit(() => apply(v), labelOf(id));
    } else {
      notice(`Use um ${integer ? 'número inteiro' : 'valor'} de ${fmt(min, 2)} a ${fmt(max, 2)}.`);
      draw();
    }
  });
}

// Guarda a arte ao focar: ao tocar em outra peça, o campo perde o foco depois da seleção.
let focused = null;
for (const id of ['artW', 'artH', 'artQty', 'lpi', 'angle']) $(id).addEventListener('focus', () => (focused = current()?.art));
const edited = () => state.arts.find((a) => a.id === focused);
numberField('artW', 0.5, 200, (v) => edited() && resize(edited(), v));
numberField('artH', 0.5, 500, (v) => edited() && resize(edited(), v / edited().ratio));
numberField('artQty', 1, 300, (v) => edited() && setCopies(edited(), v), true);
numberField('lpi', 10, 65, (v) => edited() && (edited().lpi = v), true);
numberField('angle', 0, 90, (v) => edited() && (edited().angle = v));
numberField('sheetW', 10, 200, (v) => (state.sheetW = v));
numberField('sheetH', 5, 1000, (v) => (state.sheetH = v), false, () => (state.sheetH = null));
$('preset').addEventListener('change', () => {
  const v = $('preset').value;
  if (v === 'custom') {
    // Parte da folha atual; a medida é digitada no painel Folha.
    openPanel('sheet');
    $('sheetW').focus();
    $('sheetW').select();
    return;
  }
  const [w, h] = v.split('x').map(Number);
  notice();
  commit(() => Object.assign(state, { sheetW: w, sheetH: h || null }), 'Tamanho da folha');
});
$('flip').addEventListener('click', () => commit(() => Object.assign(state, { sheetW: state.sheetH, sheetH: state.sheetW }), 'Virar folha'));
$('fitSheet').addEventListener('click', () =>
  commit(() => {
    const art = artOf(current());
    resize(art, Math.floor(roomFor(art.ratio) * 10) / 10);
  }, 'Caber na folha'),
);
numberField('gap', 0, 5, (v) => (state.gap = v));
numberField('fine', 0.1, 5, (v) => (state.fine = v));

const tweak = (id, read) =>
  $(id).addEventListener('change', () => {
    const { id: art } = artOf(current());
    const change = { ...read($(id)), tuned: true };
    pill('Aplicando…');
    // Dá tempo de a tela mostrar o aviso antes do cálculo.
    setTimeout(() => {
      const target = state.arts.find((a) => a.id === art);
      if (target) commit(() => retouch(target, change), labelOf(id));
      else pill();
    }, 30);
  });
tweak('bgOn', (el) => ({ bg: el.checked }));
tweak('bgTol', (el) => ({ tol: Number(el.value) }));
tweak('bgHoles', (el) => ({ holes: el.checked }));
tweak('solid', (el) => ({ solid: el.checked }));
for (const id of SLIDERS) {
  tweak(id, (el) => ({ [id]: Number(el.value) }));
  $(id).addEventListener('input', () => showValue($(id)));
}
for (const id of CHOICES) {
  tweak(id, (el) => {
    const change = { [id]: id === 'wearSize' ? Number(el.value) : el.value };
    // Ao ligar, começa pela cor que mais aparece, e não por uma que talvez nem exista na arte.
    const art = artOf(current());
    if (id === 'knock' && el.value && !art.knock) change.knockColor = toHex(core.palette(pixels(assets.get(art.id).original), { count: 1 })[0] ?? [0, 0, 0]);
    return change;
  });
}
tweak('thick', (el) => ({ thick: el.checked }));
tweak('outColor', (el) => ({ outColor: el.value }));
tweak('shape', (el) => ({ shape: el.value }));
tweak('ht', (el) => ({ ht: el.value }));
tweak('htShirt', (el) => ({ shirt: el.value }));
tweak('ink', (el) => ({ ink: Number(el.value) }));
tweak('mode', (el) => ({ mode: el.value }));
tweak('cut', (el) => ({ cut: Number(el.value) }));
$('fit300').addEventListener('click', () =>
  commit(() => {
    const art = artOf(current());
    resize(art, (assets.get(art.id).base.width * 2.54) / core.DPI);
  }, 'Tamanho em 300 DPI'),
);

$('rotate').addEventListener('change', () => commit(() => (state.rotate = $('rotate').checked), labelOf('rotate')));
$('autoOn').addEventListener('change', () => commit(() => (state.prepare = $('autoOn').checked), labelOf('autoOn')));
async function useRecipe(recipe) {
  const { id, s: scale } = artOf(current());
  $('autoRedo').disabled = true;
  pill('Aplicando…');
  const prep = applyRecipe(recipe, await prepare(assets.get(id).original, scale));
  $('autoRedo').disabled = false;
  const art = state.arts.find((a) => a.id === id);
  if (art) commit(() => retouch(art, { ...prep.settings, done: prep.done, recipe, tuned: false }), `Receita: ${[...$('recipe').options].find((o) => o.value === recipe).text}`);
}
$('autoRedo').addEventListener('click', () => useRecipe($('recipe').value));
$('toAll').addEventListener('click', () => {
  const { id } = artOf(current());
  pill('Aplicando…');
  setTimeout(() => {
    const from = state.arts.find((a) => a.id === id);
    const copy = Object.fromEntries(Object.keys(UNTOUCHED).map((k) => [k, from[k]]));
    commit(() => {
      for (const art of state.arts) if (art !== from) retouch(art, { ...copy, done: [`Ajustes copiados de ${from.name}.`], recipe: from.recipe, tuned: false });
    }, 'Ajustes em todas as artes');
  }, 20);
});
$('autoOff').addEventListener('click', () =>
  commit(() => retouch(artOf(current()), { ...UNTOUCHED, done: null, recipe: 'auto', tuned: false }), 'Voltar ao original'),
);
$('pack').addEventListener('click', () => commit(() => (state.auto = true), 'Encaixar artes'));
$('autoPack').addEventListener('change', () => commit(() => (state.auto = $('autoPack').checked), labelOf('autoPack')));
$('undo').addEventListener('click', () => travel(-1));
$('redo').addEventListener('click', () => travel(1));
$('del').addEventListener('click', removeSelected);
$('dup').addEventListener('click', () =>
  commit(() => {
    const art = artOf(current());
    setCopies(art, state.pieces.filter((p) => p.art === art.id).length + 1);
  }, 'Duplicar'),
);
$('variant').addEventListener('click', () =>
  commit(() => {
    const from = artOf(current());
    const base = from.name.replace(/ \(versão \d+\)$/, '');
    let n = 2;
    while (state.arts.some((a) => a.name === `${base} (versão ${n})`)) n++;
    const art = { ...structuredClone(from), id: uid(), name: `${base} (versão ${n})` };
    // A imagem original é a mesma; só os ajustes passam a ser independentes.
    const { original, blob, flat, opaque } = assets.get(from.id);
    assets.set(art.id, { original, blob, flat, opaque });
    process(art);
    state.arts.push(art);
    setCopies(art, 1);
    selected = state.pieces.at(-1).id;
  }, 'Nova versão'),
);
$('turn').addEventListener('click', () =>
  commit(() => {
    state.auto = false;
    const p = current();
    p.rot = (p.rot + 90) % 360;
    moveTo(p, p.x, p.y);
  }, 'Girar 90°'),
);
$('clear').addEventListener('click', () =>
  commit(() => Object.assign(state, { arts: [], pieces: [], samples: false, auto: true }), 'Nova folha'),
);
$('arts').addEventListener('click', (e) => {
  const eye = e.target.closest('.eye')?.dataset.eye;
  if (eye) {
    toggleArt(eye);
    return $('arts').querySelector(`[data-eye="${eye}"]`).focus({ preventScroll: true });
  }
  const id = e.target.closest('button')?.dataset.art;
  if (!id) return;
  selected = state.pieces.find((p) => p.art === id).id;
  draw();
});
$('shirt').addEventListener('change', paintGround);
function toggleArt(id) {
  const art = state.arts.find((a) => a.id === id);
  commit(() => (art.hidden = !art.hidden), art.hidden ? 'Mostrar camada' : 'Ocultar camada');
}
/** Encosta ou centraliza a arte na folha. */
for (const b of document.querySelectorAll('[data-align]')) {
  b.addEventListener('click', () =>
    commit(() => {
      state.auto = false;
      const p = current();
      const box = boxOf(p);
      const [w, h] = [state.sheetW - box.w, (state.sheetH ?? usedLength()) - box.h];
      const to = { left: { x: state.gap }, center: { x: w / 2 }, right: { x: w - state.gap }, top: { y: state.gap }, middle: { y: h / 2 } }[b.dataset.align];
      moveTo(p, to.x ?? p.x, to.y ?? p.y);
    }, b.getAttribute('aria-label')),
  );
}

/* ---------- ferramentas ---------- */

let tool = 'move';
let spaceDown = false;
/** Mão, pela ferramenta ou enquanto a barra de espaço está apertada. */
const panTool = () => tool === 'hand' || spaceDown;
function setTool(name) {
  if (artView.ART_TOOLS.includes(name) && !editing) {
    if (!selectedArt() && (name === 'text' || name === 'shape' || name === 'pen')) return newArt(name); // do zero
    if (!openArt()) return;
  }
  settleLive();
  if (!editing && picking !== (name === 'pick')) setPicking(name === 'pick');
  tool = name;
  document.querySelector('.options').scrollLeft = 0;
  if (editing) artView.setTool(name);
  syncTool();
}
function syncTool() {
  $('sheet').parentElement.dataset.tool = $('view').dataset.tool = spaceDown ? 'hand' : tool;
  for (const b of document.querySelectorAll('[data-tool-pick]')) b.setAttribute('aria-pressed', b.dataset.toolPick === tool);
  for (const el of document.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(tool) || (el.dataset.at ?? (editing ? 'art' : 'sheet')) !== (editing ? 'art' : 'sheet');
  $('artCanvas').dataset.tool = spaceDown ? 'hand' : tool;
  if (editing) artView.syncOptions();
  objPanel.sync();
}
for (const b of document.querySelectorAll('[data-tool-pick]')) b.addEventListener('click', () => setTool(b.dataset.toolPick));
$('view').addEventListener('click', (e) => {
  if (tool !== 'zoom' || spaceDown || panned) return (panned = false);
  setZoom(e.altKey ? zoom / 1.6 : zoom * 1.6, e.clientX, e.clientY);
});
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || e.target.closest('button:not(.piece), input, select, textarea, summary, dialog, [role=menu]')) return;
  e.preventDefault();
  spaceDown = true;
  syncTool();
});

/* ---------- retoque da arte ---------- */

let editing = null; // id da arte aberta para retoque
let trial = null; // desfoque sendo ajustado, ainda fora da lista

/** Abre a arte escolhida em uma aba própria, para mexer nos pixels dela. */
function openArt(name) {
  const art = selectedArt();
  if (!art || art.hidden) {
    pill(art ? 'Mostre a camada antes de retocar.' : 'Clique antes na arte que quer retocar.');
    return false;
  }
  if (picking) setPicking(false);
  if (editing && editing !== art.id) settleOpen();
  const asset = assets.get(art.id);
  const first = !editing;
  if (editing !== art.id) chosen = null;
  editing = art.id;
  syncEdits(art, asset);
  document.body.classList.add('arting');
  $('artCanvas').hidden = false;
  $('view').inert = true;
  if (first && PHONE) showPanels(false); // no celular, a arte usa a tela toda
  if (name) tool = name;
  const { canvas } = asset.edit;
  artView.open({ id: art.id, canvas, width: canvas.width, height: canvas.height, box: () => core.visibleBox(asset.edit.img) ?? { x: 0, y: 0, w: canvas.width, h: canvas.height } });
  artView.setTool(tool);
  $('taskbar').hidden = true;
  drawInner();
  pill();
  return true;
}
/** Refaz contorno, retícula e recorte da arte que estava aberta. */
function settleOpen() {
  dropTrial();
  settleLive();
  chosen = null;
  const art = state.arts.find((a) => a.id === editing);
  const asset = assets.get(editing);
  editing = null;
  if (!art) return;
  if (asset.edit) asset.edit.canvas = null;
  settle(art);
}
function closeArt() {
  if (!editing) return;
  artView.finishPen();
  artView.close();
  settleOpen();
  document.body.classList.remove('arting');
  $('artCanvas').hidden = true;
  $('view').inert = false;
  if (PHONE) showPanels(true);
  $('zoomText').value = `${Math.round(zoom * 100)}%`;
  tool = 'move';
  syncTool();
  refresh();
}
/** Escolher outra camada com uma arte aberta abre essa outra. */
function followSelection() {
  if (!editing) return;
  const art = selectedArt();
  if (!art || art.hidden) closeArt();
  else if (art.id !== editing || !artView.shows(assets.get(art.id).edit?.canvas)) {
    if (art.id === editing) syncEdits(art, assets.get(art.id));
    openArt();
  }
}

const openEdit = () => assets.get(editing).edit;
/** Mostra na tela a área que mudou. */
function touched(rect) {
  if (!rect || rect.w <= 0 || rect.h <= 0) return;
  const { canvas, img } = openEdit();
  canvas.getContext('2d').putImageData(img, 0, 0, rect.x, rect.y, rect.w, rect.h);
  artView.draw();
}
/** Um retoque pronto entra na lista da arte e no histórico. */
function finishEdit(stroke, label) {
  const id = uid();
  if (label) stroke.op.label = label;
  ops.set(id, stroke.op);
  openEdit().done.push({ id, before: stroke.before });
  const art = state.arts.find((a) => a.id === editing);
  commit(() => (art.edits = [...(art.edits ?? []), id]), label ?? artView.LABELS[stroke.op.t]);
}
function takeBack(stroke) {
  const { img } = openEdit();
  restore(img, stroke.before);
  touched({ x: 0, y: 0, w: img.width, h: img.height });
}
function dropTrial() {
  $('blurBox').hidden = true;
  if (!trial?.stroke) return (trial = null);
  takeBack(trial.stroke);
  trial = null;
}
function applyEdit(op, label) {
  dropTrial();
  settleLive();
  pill('Aplicando…');
  setTimeout(() => {
    if (!editing) return;
    const stroke = startStroke(openEdit().img, op);
    stroke.end();
    touched(stroke.take());
    finishEdit(stroke, label);
  }, 20);
}

/* ---------- textos, formas e imagens dentro da arte ---------- */
// O objeto é um item da lista de retoques. Mexer nele cria um item novo no lugar do antigo,
// e o histórico anda como sempre. Enquanto é mexido (`live`), ele sai dos pixels e é desenhado por cima.

const NEW = 'novo';
let chosen = null; // id do objeto escolhido
let live = null; // { id, op, base: retoques já nos pixels, above: objetos por cima dele }
let lastText = { font: 'Anton', bold: false, italic: false, caps: false, align: 'center' };
const bare = (id) => id.replace('-', '');
const openedArt = () => state.arts.find((a) => a.id === editing);
/** Versões do mesmo objeto têm o mesmo começo de id. */
const root = (id) => bare(id).split('~')[0];

setPainter(objects);
objects.setCutter((canvas) => {
  const img = pixels(canvas);
  core.removeFlatBackground(img, { tolerance: 28, holes: false });
  return cropTo(img, { x: 0, y: 0, w: img.width, h: img.height });
});

function objectsIn(art, withLive = false) {
  const list = (art?.edits ?? []).filter((id) => id[0] !== '-' && objects.isObject(ops.get(id))).map((id) => ({ id, op: withLive && live?.id === id ? live.op : ops.get(id) }));
  if (withLive && live?.id === NEW) list.push({ id: NEW, op: live.op });
  return list;
}
function chosenOp() {
  if (!editing || !chosen) return null;
  return live?.id === chosen ? live.op : (ops.get(chosen) ?? null);
}
/** Depois de desfazer, a escolha continua no mesmo objeto, na versão que vale agora. */
function keepChosen() {
  if (chosen) chosen = openedArt()?.edits.find((id) => id[0] !== '-' && root(id) === root(chosen)) ?? null;
}
function choose(id) {
  if (id === chosen) return;
  settleLive();
  chosen = id;
  objPanel.sync();
  drawInner();
  artView.draw();
}

/** Tira o objeto dos pixels, para ele poder ser redesenhado a cada movimento. */
function goLive(id) {
  const list = editsOf(openedArt());
  const at = list.indexOf(id);
  const rest = list.slice(at + 1);
  const loose = rest.every((x) => objects.isObject(ops.get(x)));
  live = { id, op: ops.get(id), base: loose ? list.slice(0, at) : list.filter((x) => x !== id), above: loose ? rest : [] };
  syncEdits(openedArt(), assets.get(editing));
}
function loadFont(op) {
  if (fonts.isReady(op)) return;
  fonts.ready(op).then(() => {
    objects.forget(op);
    if (live) objects.forget(live.op);
    artView.draw();
    objPanel.sync();
  });
}
function changeLive(op) {
  if (!chosen) return;
  dropTrial();
  if (!live) goLive(chosen);
  live.op = op;
  loadFont(op);
  artView.draw();
  objPanel.sync();
}
function createLive(op) {
  if (live?.id !== NEW) {
    settleLive();
    dropTrial();
    live = { id: NEW, base: editsOf(openedArt()), above: [] };
    chosen = NEW;
  }
  live.op = op;
  loadFont(op);
  artView.draw();
  objPanel.sync();
}
function forgetLive() {
  if (!live) return;
  if (live.id === NEW) chosen = null;
  live = null;
  syncEdits(openedArt(), assets.get(editing));
  objPanel.sync();
  artView.draw();
}
/** Grava no histórico o que mudou no objeto. */
function settleLive(label = 'Ajuste do objeto') {
  if (!live) return;
  const { id, op } = live;
  const empty = op.t === 'text' && !op.text.trim();
  if (id !== NEW && ops.get(id) === op) return forgetLive();
  if (id === NEW && empty) return forgetLive();
  live = null;
  const next = `${id === NEW ? uid() : root(id)}~${uid()}`;
  if (op.t === 'text') lastText = { font: op.font, bold: op.bold, italic: op.italic, caps: op.caps, align: op.align };
  if (!empty) ops.set(next, op);
  chosen = empty ? null : next;
  commit(() => {
    const art = openedArt();
    const edits = art.edits ?? [];
    art.edits = id === NEW ? [...edits, next] : empty ? edits.filter((x) => x !== id) : edits.map((x) => (x === id ? next : x));
  }, empty ? 'Excluir texto' : label);
  if (!empty && !fonts.isReady(op)) fonts.ready(op).then(() => repaint(op));
}
/** A fonte chegou depois do desenho: refaz as artes que a usam. */
function repaint(op) {
  objects.forget(op);
  for (const art of state.arts) {
    if (!(art.edits ?? []).some((id) => ops.get(bare(id)) === op)) continue;
    const asset = assets.get(art.id);
    asset.edit = asset.key = null;
    if (art.id !== editing) settle(art);
  }
  refresh();
}

/* Digitar: o texto aparece na arte enquanto a pessoa escreve na caixa. */
function writeAt({ x, y }) {
  const { width } = openEdit().img;
  createLive(objects.make({ t: 'text', text: '', ...lastText, size: Math.round(width / 7), color: artView.colors.front, x, y }));
  typeText();
}
function typeText() {
  const op = chosenOp();
  if (op?.t !== 'text') return;
  const box = $('typeBox');
  box.value = op.text;
  box.hidden = false;
  const place = artView.place();
  const board = box.offsetParent.getBoundingClientRect();
  const [x, y] = objects.spot(op, 0.5, op.text ? 1 : 0.5);
  const [px, py] = [place.left + x * place.zoom - board.left, place.top + y * place.zoom - board.top];
  box.style.left = `${Math.max(22, Math.min(board.width - box.offsetWidth - 8, px - box.offsetWidth / 2))}px`;
  box.style.top = `${Math.max(24, Math.min(board.height - box.offsetHeight - 60, py + 34))}px`;
  box.focus();
  box.select();
  if (PHONE) setTimeout(() => !box.hidden && artView.reveal(), 400); // espera o teclado abrir
}
$('typeBox').addEventListener('input', () => {
  const op = chosenOp();
  if (op) changeLive({ ...op, text: $('typeBox').value });
});
$('typeBox').addEventListener('blur', () => {
  $('typeBox').hidden = true;
  settleLive('Texto');
});
$('typeBox').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) $('artCanvas').focus();
});

/* Camadas da arte aberta. Retoques seguidos contam como uma camada só. */
function layersIn(art) {
  const rows = [];
  for (const entry of art.edits ?? []) {
    const op = ops.get(bare(entry));
    const on = entry[0] !== '-';
    if (objects.isObject(op)) rows.push({ id: bare(entry), op, on, entries: [entry] });
    else if (rows.at(-1)?.ids) {
      rows.at(-1).ids.push(bare(entry));
      rows.at(-1).entries.push(entry);
      rows.at(-1).on ||= on;
    } else rows.push({ ids: [bare(entry)], on, entries: [entry] });
  }
  return rows;
}
function drawInner() {
  const art = openedArt();
  if (art) objPanel.drawInner(layersIn(art), { blank: art.scratch, url: art.scratch ? null : (assets.get(art.id).face ??= faceOf(art)) });
}
function faceOf(art) {
  const { original } = assets.get(art.id);
  const s = Math.min(1, 76 / Math.max(original.width, original.height));
  return toCanvas(original, Math.max(1, Math.round(original.width * s)), Math.max(1, Math.round(original.height * s))).toDataURL();
}
const setLayers = (rows, label) => commit(() => (openedArt().edits = rows.flatMap((r) => r.entries)), label);
function moveLayer(by) {
  settleLive();
  const rows = layersIn(openedArt());
  const at = rows.findIndex((r) => r.id === chosen);
  if (at < 0 || !rows[at + by]) return;
  [rows[at], rows[at + by]] = [rows[at + by], rows[at]];
  setLayers(rows, by > 0 ? 'Subir camada' : 'Descer camada');
}
function toggleLayer(id) {
  settleLive();
  const rows = layersIn(openedArt());
  const row = rows.find((r) => r.id === id || r.ids?.includes(id));
  row.entries = row.entries.map((x) => (row.on ? `-${bare(x)}` : bare(x)));
  if (row.id === chosen) chosen = null;
  setLayers(rows, row.on ? 'Ocultar camada' : 'Mostrar camada');
}

function act(what) {
  const op = chosenOp();
  if (what === 'place') return $('placeIt').click();
  if (!op) return;
  const { width, height } = openEdit().img;
  if (what === 'type') typeText();
  else if (what === 'more') {
    openPanel('props');
    if (PHONE) setTimeout(artView.reveal, 60); // o painel encolhe a área da arte
  }
  else if (what === 'mask') setTool('mask');
  else if (what === 'unmask') {
    changeLive({ ...op, mask: null });
    settleLive('Tirar máscara');
  } else if (what === 'up' || what === 'down') moveLayer(what === 'up' ? 1 : -1);
  else if (what === 'grow') growToFit(op);
  else if (what === 'del') {
    forgetLive();
    const id = chosen;
    if (!id) return;
    chosen = null;
    commit(() => (openedArt().edits = openedArt().edits.filter((x) => x !== id)), 'Excluir objeto');
  } else if (what === 'dup') {
    settleLive();
    const by = Math.round(Math.min(width, height) / 30);
    createLive({ ...chosenOp(), x: op.x + by, y: op.y + by });
    settleLive('Duplicar objeto');
  } else {
    const [cx, cy] = objects.spot(op, 0.5, 0.5);
    changeLive({ ...op, ...(what === 'midX' ? { x: op.x + width / 2 - cx } : { y: op.y + height / 2 - cy }) });
    settleLive('Centralizar');
  }
}

/* Colocar imagem dentro da arte aberta. */
async function placeFiles(files) {
  const bad = [];
  for (const file of files) {
    try {
      const bmp = await createImageBitmap(file);
      const s = Math.min(1, Math.sqrt(MAX_PIXELS / 2 / (bmp.width * bmp.height)));
      const canvas = toCanvas(bmp, Math.max(1, Math.round(bmp.width * s)), Math.max(1, Math.round(bmp.height * s)));
      bmp.close();
      if (!editing) return;
      const src = uid();
      objects.media.set(src, { blob: s === 1 ? file : undefined, canvas });
      const { width, height } = openEdit().img;
      const fit = Math.min((width * 0.8) / canvas.width, (height * 0.8) / canvas.height);
      createLive(objects.make({ t: 'image', src, name: (file.name ?? 'Imagem').replace(/\.[^.]+$/, ''), x: width / 2, y: height / 2, w: canvas.width * fit, h: canvas.height * fit }));
      settleLive('Colocar imagem');
      setTool('move');
    } catch {
      bad.push(file.name);
    }
  }
  if (bad.length) notice(`Não consegui abrir ${bad.join(', ')}. Use PNG, JPG ou WebP.`);
}
$('placeIt').addEventListener('click', () => {
  if (!editing && !(selectedArt() ? openArt('move') : newArt('place'))) return;
  syncTool();
  $('placeFile').click();
});
$('placeFile').addEventListener('change', async () => {
  const files = [...$('placeFile').files];
  $('placeFile').value = '';
  if (files.length) await placeFiles(files);
});

/* Arte nova, em branco. */
let afterNew = null; // ferramenta que pediu a arte nova
const BLANK_PIXELS = PHONE ? 9e6 : MAX_PIXELS; // o celular tem menos memória
const inCm = (id) => {
  const v = num($(id).value);
  return v >= 1 && v <= 150 ? v : null;
};
const densityFor = (w, h) => Math.min(core.DPI / 2.54, Math.sqrt(BLANK_PIXELS / (w * h)));
function noteBlank() {
  const [w, h] = [inCm('blankW'), inCm('blankH')];
  $('blankOk').disabled = !w || !h;
  $('blankNote').textContent = w && h ? `${Math.round(densityFor(w, h) * 2.54)} DPI neste tamanho. O fundo é transparente.` : 'Use medidas de 1 a 150 cm.';
}
function newArt(then = null) {
  settleLive();
  afterNew = typeof then === 'string' ? then : 'move';
  let n = 1;
  while (state.arts.some((a) => a.name === `Arte ${n}`)) n++;
  $('blankName').value = `Arte ${n}`;
  if (!$('blankW').value) {
    $('blankSize').value = PHONE ? '20x28' : '30x40';
    pickBlank();
  }
  noteBlank();
  $('blank').showModal();
}
function pickBlank() {
  const [w, h] = $('blankSize').value.split('x');
  if (h) [$('blankW').value, $('blankH').value] = [w.replace('.', ','), h.replace('.', ',')];
  else $('blankW').focus();
  noteBlank();
}
$('newArt').addEventListener('click', () => newArt());
$('blankSize').addEventListener('change', pickBlank);
for (const id of ['blankW', 'blankH']) $(id).addEventListener('input', () => (($('blankSize').value = ''), noteBlank()));
$('blankNo').addEventListener('click', () => $('blank').close());
$('blank').querySelector('form').addEventListener('submit', () => {
  const [w, h] = [inCm('blankW'), inCm('blankH')];
  if (!w || !h) return;
  closeArt();
  const ppcm = densityFor(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(w * ppcm);
  canvas.height = Math.floor(h * ppcm);
  commit(() => {
    if (state.samples) Object.assign(state, { samples: false, arts: [], pieces: [], auto: true });
    const art = addArt(canvas, { name: $('blankName').value.trim() || 'Arte', w });
    art.scratch = true;
    selected = state.pieces.find((p) => p.art === art.id).id;
  }, 'Nova arte');
  openArt(afterNew === 'place' ? 'move' : afterNew);
  syncTool();
  draw();
  if (afterNew === 'place') $('placeFile').click();
});

/* Aumentar a tela da arte. O conteúdo não muda de tamanho impresso. */
function growCanvas({ l, t, r, b }) {
  const art = openedArt() ?? selectedArt();
  const { original } = assets.get(art.id);
  const was = art.pad ?? NO_PAD;
  const pad = { l: was.l + l, t: was.t + t, r: was.r + r, b: was.b + b };
  if ((original.width + pad.l + pad.r) * (original.height + pad.t + pad.b) > MAX_PIXELS) {
    pill('A arte ficaria grande demais. Diminua o objeto.');
    return;
  }
  settleLive();
  artView.clearMarks();
  commit(() => {
    art.edits = (art.edits ?? []).map((entry) => {
      const id = bare(entry);
      const next = `${root(id)}~${uid()}`;
      ops.set(next, shifted(ops.get(id), l, t));
      if (id === chosen) chosen = next;
      return entry[0] === '-' ? `-${next}` : next;
    });
    retouch(art, { pad });
  }, 'Ampliar a tela');
}
/** Quanto o objeto passa de cada lado da arte. */
function overflow(op) {
  const { width, height } = openEdit().img;
  const box = objects.bounds(op);
  return { l: Math.max(0, -box.x), t: Math.max(0, -box.y), r: Math.max(0, box.x + box.w - width), b: Math.max(0, box.y + box.h - height) };
}
const growToFit = (op) => growCanvas(overflow(op));
const canvasOf = (art) => {
  const { original } = assets.get(art.id);
  const p = art.pad ?? NO_PAD;
  return { w: original.width + p.l + p.r, h: original.height + p.t + p.b };
};
function openGrow() {
  const art = selectedArt();
  const { w, h } = canvasOf(art);
  $('growW').value = fmt(w / art.s);
  $('growH').value = fmt(h / art.s);
  noteGrow();
  $('growBox').showModal();
}
function growWanted() {
  const art = selectedArt();
  const { w, h } = canvasOf(art);
  const [nw, nh] = [num($('growW').value), num($('growH').value)];
  if (!(nw > 0 && nh > 0)) return { problem: 'Digite as duas medidas.' };
  // 0,06 cm de folga: o campo mostra a medida arredondada.
  if (nw < w / art.s - 0.06 || nh < h / art.s - 0.06) return { problem: `A tela já tem ${fmt(w / art.s)} × ${fmt(h / art.s)} cm. Para diminuir, use o Corte.` };
  const [dx, dy] = [Math.max(0, Math.round(nw * art.s - w)), Math.max(0, Math.round(nh * art.s - h))];
  if ((w + dx) * (h + dy) > MAX_PIXELS) return { problem: 'Esta medida é grande demais para a resolução da arte.' };
  return { l: dx >> 1, r: dx - (dx >> 1), t: dy >> 1, b: dy - (dy >> 1) };
}
function noteGrow() {
  const { problem } = growWanted();
  $('growNote').textContent = problem ?? '';
  $('growOk').disabled = Boolean(problem);
}
for (const id of ['growW', 'growH']) $(id).addEventListener('input', noteGrow);
$('growNo').addEventListener('click', () => $('growBox').close());
$('growBox').querySelector('form').addEventListener('submit', () => {
  const pad = growWanted();
  if (!pad.problem) growCanvas(pad);
});

objPanel.init({
  chosen: chosenOp,
  chosenId: () => chosen,
  scale: () => openedArt()?.s ?? 1,
  tool: () => tool,
  outside: () => Object.values(overflow(chosenOp())).some((v) => v > 2),
  change: changeLive,
  settle: settleLive,
  act,
  toggle: toggleLayer,
  shapeKind: (kind) => artView.setKind('shape', kind),
  pickRow: (id) => {
    if (!objects.isObject(ops.get(id))) return openGroup('edits');
    if (!['move', 'text', 'shape', 'mask'].includes(tool)) setTool('move');
    if (openedArt().edits.includes(id)) choose(id);
  },
});

/* Desfoques de menu: um painel pequeno, com o resultado na própria arte. */
const BLURS = {
  gauss: { name: 'Desfoque gaussiano', amount: 'Raio', max: 60, start: 6, unit: ' px' },
  motion: { name: 'Desfoque de movimento', amount: 'Distância', max: 200, start: 40, unit: ' px' },
  zoom: { name: 'Desfoque de zoom', amount: 'Força', max: 60, start: 15, unit: '%' },
};
function openBlur(kind) {
  if (!editing && !openArt()) return;
  syncTool();
  dropTrial();
  settleLive();
  const { name, amount, max, start } = BLURS[kind];
  trial = { kind, stroke: null };
  $('blurTitle').textContent = name;
  $('blurAmountText').textContent = amount;
  $('blurAmount').max = max;
  $('blurAmount').value = start;
  $('blurAngleBox').hidden = kind !== 'motion';
  $('blurWhere').textContent = artView.selection() ? 'Só dentro da seleção.' : 'Na arte toda. Para uma parte, selecione antes.';
  $('blurBox').hidden = false;
  $('blurAmount').focus();
  tryBlur();
}
let blurTimer;
function tryBlur() {
  if (!trial) return;
  $('blurAmountOut').textContent = `${$('blurAmount').value}${BLURS[trial.kind].unit}`;
  $('blurAngleOut').textContent = `${$('blurAngle').value}°`;
  clearTimeout(blurTimer);
  blurTimer = setTimeout(runBlur, 60);
}
function runBlur() {
  clearTimeout(blurTimer);
  blurTimer = null;
  if (!trial || !editing) return;
  if (trial.stroke) takeBack(trial.stroke);
  const sel = artView.selection();
  const op = { t: trial.kind, radius: Number($('blurAmount').value), keep: $('blurKeep').checked, ...(trial.kind === 'motion' && { angle: Number($('blurAngle').value) }), ...(sel && { sel }) };
  trial.stroke = startStroke(openEdit().img, op);
  trial.stroke.end();
  touched(trial.stroke.take());
}
for (const id of ['blurAmount', 'blurAngle', 'blurKeep']) $(id).addEventListener('input', tryBlur);
$('blurCancel').addEventListener('click', dropTrial);
$('blurOk').addEventListener('click', () => {
  if (blurTimer || !trial.stroke) runBlur();
  const { stroke } = trial;
  trial = null;
  $('blurBox').hidden = true;
  finishEdit(stroke);
});
$('blurBox').addEventListener('keydown', (e) => e.key === 'Escape' && dropTrial());

const setEdits = (change, label) => commit(() => {
  const art = selectedArt();
  retouch(art, { edits: change(art.edits) });
}, label);
$('edits').addEventListener('click', (e) => {
  const { editEye, editDrop } = e.target.closest('button')?.dataset ?? {};
  const id = editEye ?? editDrop;
  if (!id) return;
  dropTrial();
  if (editEye) setEdits((list) => list.map((x) => (x === id ? `-${id}` : x === `-${id}` ? id : x)), 'Mostrar ou esconder retoque');
  else setEdits((list) => list.filter((x) => x !== id && x !== `-${id}`), 'Apagar retoque');
  $('edits').querySelector(`[data-edit-eye="${id}"]`)?.focus({ preventScroll: true });
});
$('editsClear').addEventListener('click', () => (dropTrial(), setEdits((list) => list.filter((id) => objects.isObject(ops.get(id.replace('-', '')))), 'Apagar retoques')));
$('retouchIt').addEventListener('click', () => openToEdit());
/** Arte com textos ou formas abre pronta para mover; as outras, para retocar. */
const openToEdit = () => (objectsIn(selectedArt()).length || selectedArt()?.scratch ? openArt('move') && syncTool() : setTool('brush'));
$('sheet').addEventListener('dblclick', (e) => e.target.closest('.piece') && openToEdit());
$('sheetTab').addEventListener('click', closeArt);
$('artClose').addEventListener('click', closeArt);
// Estas ações usam a arte pronta, então voltam antes para a folha.
for (const id of ['save', 'saveOne', 'wearIt', 'inspect', 'variant', 'dup', 'turn', 'pack', 'clear', 'pickIt', 'del']) $(id).addEventListener('click', closeArt, true);

artView.init({
  begin: (op) => (dropTrial(), settleLive(), startStroke(openEdit().img, op)),
  finish: (stroke) => finishEdit(stroke),
  cancel: takeBack,
  apply: applyEdit,
  touched,
  image: () => openEdit().img,
  moved: () => {
    setIfIdle('zoomText', `${artView.zoomPercent()}%`);
    drawRulers();
    syncShell();
  },
  ground: () => {
    const v = sheetGround();
    return v === 'none' ? null : v;
  },
  panning: () => panTool(),
  selected: (on) => {
    document.body.classList.toggle('selected', on);
    if (trial) dropTrial();
  },
  say: (text) => pill(text),
  objects: () => objectsIn(state.arts.find((a) => a.id === editing), true),
  overlay: () => live && [live.op, ...live.above.map((id) => ops.get(id))],
  chosen: chosenOp,
  chosenId: () => chosen,
  creating: () => live?.id === NEW,
  choose,
  change: changeLive,
  create: createLive,
  settle: settleLive,
  forget: forgetLive,
  handTo: setTool,
  type: typeText,
  typing: () => !$('typeBox').hidden,
  write: writeAt,
});

const releaseSpace = () => {
  if (!spaceDown) return;
  spaceDown = false;
  syncTool();
};
document.addEventListener('keyup', (e) => e.code === 'Space' && releaseSpace());
window.addEventListener('blur', releaseSpace);

/* ---------- zoom da folha ---------- */

/** Muda o zoom mantendo parado o ponto (x, y) da tela. Sem ponto, usa o centro da área. */
function setZoom(z, x, y) {
  if (editing) return artView.setZoom(z);
  const view = $('view');
  const area = view.getBoundingClientRect();
  x ??= area.left + area.width / 2;
  y ??= area.top + area.height / 2;
  const before = $('sheet').getBoundingClientRect();
  const fx = (x - before.left) / before.width;
  const fy = (y - before.top) / before.height;
  zoom = Math.max(0.5, Math.min(16, z));
  $('film').style.setProperty('--zoom', zoom);
  const after = $('sheet').getBoundingClientRect();
  view.scrollLeft += after.left + fx * after.width - x;
  view.scrollTop += after.top + fy * after.height - y;
  setIfIdle('zoomText', `${Math.round(zoom * 100)}%`);
  drawRulers();
  syncShell();
  sharpenSoon();
}
const zoomNow = () => (editing ? artView.zoomPercent() / 100 : zoom);
$('zoomIn').addEventListener('click', () => setZoom(zoomNow() * 1.4));
$('zoomOut').addEventListener('click', () => setZoom(zoomNow() / 1.4));
$('zoomText').addEventListener('change', () => {
  const v = num($('zoomText').value.replace('%', ''));
  $('zoomText').blur();
  setZoom(v > 0 ? v / 100 : zoomNow());
});
$('zoomSheet').addEventListener('click', () => {
  if (editing) return artView.fit();
  setZoom(1);
  $('view').scrollTo(0, 0);
});
/** Aproxima até a arte escolhida encher a área. */
$('zoomArt').addEventListener('click', () => {
  if (editing) return artView.fit();
  const view = $('view').getBoundingClientRect();
  const el = $('sheet').querySelector('.on').getBoundingClientRect();
  setZoom(zoom * Math.min((view.width - 50) / el.width, (view.height - 50) / el.height));
  const now = $('sheet').querySelector('.on').getBoundingClientRect();
  $('view').scrollLeft += now.left + now.width / 2 - view.left - view.width / 2;
  $('view').scrollTop += now.top + now.height / 2 - view.top - view.height / 2;
});
$('view').addEventListener(
  'wheel',
  (e) => {
    if (e.shiftKey) return; // Shift e roda andam de lado, como nos outros programas
    e.preventDefault();
    setZoom(zoom * Math.exp(-(e.deltaMode ? e.deltaY * 30 : e.deltaY) / 500), e.clientX, e.clientY);
  },
  { passive: false },
);
// Mouse: arrastar fora das artes move a folha.
let panned = false;
$('view').addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button > 1 || (e.button === 0 && !panTool() && (picking || tool === 'zoom' || e.target.closest('.piece')))) return;
  const view = $('view');
  const box = view.getBoundingClientRect();
  if (e.clientX > box.left + view.clientWidth || e.clientY > box.top + view.clientHeight) return; // barra de rolagem
  e.preventDefault();
  const from = { x: e.clientX + view.scrollLeft, y: e.clientY + view.scrollTop };
  panned = false;
  const move = (ev) => {
    panned ||= Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4;
    view.scrollTo(from.x - ev.clientX, from.y - ev.clientY);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
});
// Toque: dois dedos aproximam.
let pinch = null;
const spread = ([a, b]) => ({ gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
$('view').addEventListener('touchstart', (e) => (pinch = e.touches.length === 2 ? { ...spread(e.touches), zoom } : null), { passive: true });
$('view').addEventListener(
  'touchmove',
  (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const now = spread(e.touches);
    $('view').scrollLeft -= now.x - pinch.x;
    $('view').scrollTop -= now.y - pinch.y;
    Object.assign(pinch, { x: now.x, y: now.y });
    setZoom((pinch.zoom * now.gap) / pinch.gap, now.x, now.y);
  },
  { passive: false },
);
$('view').addEventListener('touchend', (e) => {
  if (!e.touches.length) pinch = null;
});

// A folha usa miniaturas. De perto, elas são trocadas pela arte em alta.
function sharpUrl(art) {
  const asset = assets.get(art.id);
  return asset.sharp?.key === asset.finalKey ? asset.sharp.url : asset.url;
}
let sharpTimer;
function sharpenSoon() {
  clearTimeout(sharpTimer);
  sharpTimer = setTimeout(async () => {
    const cm = $('sheet').getBoundingClientRect().width / state.sheetW;
    for (const art of state.arts) {
      const asset = assets.get(art.id);
      const { work, finalKey: key, sharp } = asset;
      const side = Math.max(work.width, work.height);
      const shown = cm * art.w * Math.max(1, art.ratio) * (window.devicePixelRatio || 1);
      if (side <= 900 || shown < 1100 || sharp?.key === key) continue;
      const blob = await new Promise((ok) => work.toBlob(ok));
      if (!blob || asset.finalKey !== key || !assets.has(art.id)) continue;
      if (asset.sharp) URL.revokeObjectURL(asset.sharp.url);
      asset.sharp = { key, url: URL.createObjectURL(blob) };
      for (const p of state.pieces) {
        if (p.art !== art.id) continue;
        const img = $('sheet').querySelector(`[data-id="${p.id}"] img`);
        if (img) img.src = asset.sharp.url;
      }
    }
  }, 350);
}

/* ---------- pegar uma cor na arte ---------- */

let picking = false;
function setPicking(on) {
  picking = on;
  $('sheet').classList.toggle('picking', on);
  $('pickIt').setAttribute('aria-pressed', on);
  tool = on ? 'pick' : 'move';
  syncTool();
  pill(on ? 'Clique na cor, em cima da arte' : '');
  const el = $('sheet').querySelector('.on');
  if (!el) return;
  // Mostra a arte original, para a cor que já saiu poder ser escolhida também.
  const art = artOf(current());
  const { original } = assets.get(art.id);
  const crop = cropInOriginal(art);
  if (on) {
    const full = document.createElement('canvas');
    const s = Math.min(1, 1400 / Math.max(crop.w, crop.h));
    full.width = Math.max(1, Math.round(crop.w * s));
    full.height = Math.max(1, Math.round(crop.h * s));
    full.getContext('2d').drawImage(original, -crop.x * s, -crop.y * s, original.width * s, original.height * s);
    el.querySelector('img').src = full.toDataURL();
  } else el.querySelector('img').src = sharpUrl(art);
}
const useColor = (color) => {
  const art = selectedArt();
  pill('Aplicando…');
  setTimeout(() => commit(() => retouch(art, { knock: art.knock || 'drop', knockColor: color, tuned: true }), `Cor ${color}`), 30);
};
$('pickIt').addEventListener('click', () => {
  setPicking(!picking);
});
$('palette').addEventListener('click', (e) => {
  const color = e.target.closest('button')?.dataset.color;
  if (color) useColor(color);
});
$('sheet').addEventListener(
  'click',
  (e) => {
    if (!picking) return;
    e.stopPropagation();
    const img = $('sheet').querySelector('.on img');
    const piece = current();
    if (!piece || !e.target.closest('.piece.on')) return setPicking(false);
    const art = artOf(piece);
    const { original } = assets.get(art.id);
    const crop = cropInOriginal(art);
    const box = img.getBoundingClientRect();
    // Desfaz o giro da peça para achar o ponto na imagem.
    const u = (e.clientX - box.left) / box.width;
    const v = (e.clientY - box.top) / box.height;
    const [x, y] = { 0: [u, v], 90: [v, 1 - u], 180: [1 - u, 1 - v], 270: [1 - v, u] }[piece.rot];
    const px = Math.floor(crop.x + x * crop.w);
    const py = Math.floor(crop.y + y * crop.h);
    const [r, g, b, a] = original.getContext('2d').getImageData(px, py, 1, 1).data;
    setPicking(false);
    if (a) useColor(toHex([r, g, b]));
    else pill();
  },
  true,
);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && picking) setPicking(false);
});

$('add').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  await addFiles($('file').files);
  $('file').value = '';
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  if (editing) placeFiles(e.dataTransfer.files);
  else addFiles(e.dataTransfer.files);
});
// Colar uma imagem copiada: dentro da arte aberta, ou como arte nova na folha.
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  if (editing) placeFiles(files);
  else addFiles(files);
});

/* ---------- salvar ---------- */

/** A folha em pixels, alinhada à grade para não borrar a retícula. */
function sheetInPixels() {
  const ppcm = core.DPI / 2.54;
  const pieces = shown().map((p) => {
    const art = artOf(p);
    const box = boxOf(p);
    const { work } = assets.get(art.id);
    const turned = p.rot % 180 !== 0;
    let w = Math.max(1, Math.round(box.w * ppcm));
    let h = Math.max(1, Math.round(box.h * ppcm));
    const [iw, ih] = turned ? [work.height, work.width] : [work.width, work.height];
    const exact = Math.abs(iw - w) <= 1 && Math.abs(ih - h) <= 1;
    if (exact) [w, h] = [iw, ih];
    return {
      name: art.name,
      img: work,
      crisp: exact || isTextured(art),
      x: Math.round(box.x * ppcm),
      y: Math.round(box.y * ppcm),
      w,
      h,
      rot: p.rot,
    };
  });
  return { width: core.cmToPx(state.sheetW), height: core.cmToPx(sheetLength()), dpi: core.DPI, pieces };
}

/** Só uma arte, com os pixels dela e o DPI que dá o tamanho escolhido. */
function renderOne(art) {
  const { work } = assets.get(art.id);
  const g = work.getContext('2d');
  return core.encodePng({
    width: work.width,
    height: work.height,
    dpi: (work.width * 2.54) / art.w,
    drawBand: (y, h) => g.getImageData(0, y, work.width, h).data,
  });
}

const artFile = (art) => {
  const safe = art.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || 'arte';
  return `${safe}-${fmt(art.w)}x${fmt(art.w * art.ratio)}cm`;
};

async function build(format, onProgress) {
  const sheet = sheetInPixels();
  const base = `folha-dtf-${fmt(state.sheetW)}x${fmt(sheetLength())}cm`;
  if (format === 'png') {
    const blob = await core.encodePng({ ...sheet, drawBand: formats.painter(sheet.pieces, sheet), onProgress });
    return [blob, `${base}-300dpi.png`];
  }
  if (format === 'psd') {
    const { blob, ext } = await formats.toPsd(sheet, onProgress);
    return [blob, `${base}.${ext}`];
  }
  if (format === 'pdf') return [await formats.toPdf(sheet, onProgress), `${base}.pdf`];
  if (format === 'tiff') return [await formats.toTiff(sheet, onProgress), `${base}.tif`];
  if (format === 'jpg') {
    const shirt = sheetGround();
    return [await formats.toJpg(sheet, shirt === 'none' ? '#ffffff' : shirt), `${base}-aprovacao.jpg`];
  }
  const files = [];
  const arts = state.arts.filter((a) => !a.hidden);
  for (const art of arts) {
    const qty = state.pieces.filter((p) => p.art === art.id).length;
    let name = `${artFile(art)}-${qty}un`;
    while (files.some((f) => f.name === `${name}.png`)) name += '-b';
    files.push({ name: `${name}.png`, blob: await renderOne(art) });
    onProgress(files.length / arts.length);
  }
  return [await formats.toZip(files), `${base}-artes.zip`];
}

async function deliver(blob, filename) {
  // Na prévia do Claude, o download passa pela própria plataforma.
  if (window.claude?.use) {
    const downloads = await window.claude.use('downloads');
    if (!downloads) throw new Error('Esta prévia não permite baixar arquivos.');
    await downloads.save({ filename, data: blob });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

function failure(err) {
  if (err?.code === 'declined') return 'Download cancelado.';
  if (/extension/.test(err?.code)) return 'Esta prévia não baixa este formato. No site publicado ele funciona.';
  return `Não consegui gerar o arquivo. ${err?.message ?? ''}`;
}

$('saveOne').addEventListener('click', async () => {
  const art = artOf(current());
  $('saveOne').disabled = true;
  notice();
  try {
    await deliver(await renderOne(art), `${artFile(art)}.png`);
  } catch (err) {
    notice(failure(err));
  } finally {
    $('saveOne').disabled = false;
  }
});

$('save').addEventListener('click', () => {
  if (findProblems().outside) {
    notice('Há arte que não cabe na folha. Diminua ou mova a arte marcada em vermelho, ou escolha uma folha maior.');
    $('notice').scrollIntoView({ block: 'center' });
    return;
  }
  const troubled = state.arts.filter((a) => !a.hidden && worst(checksFor(a)) === 'bad').map((a) => a.name);
  $('outNote').textContent = troubled.length ? `A análise achou problema em: ${troubled.join(', ')}.` : '';
  $('out').showModal();
});
$('outClose').addEventListener('click', () => $('out').close());
$('out').addEventListener('cancel', (e) => busy && e.preventDefault());

$('formats').addEventListener('click', async (e) => {
  const format = e.target.closest('button')?.dataset.format;
  if (!format || busy) return;
  busy = true;
  const buttons = $('out').querySelectorAll('button');
  for (const b of buttons) b.disabled = true;
  try {
    $('outNote').textContent = 'Gerando…';
    const [blob, name] = await build(format, (f) => ($('outNote').textContent = `Gerando ${Math.round(f * 100)}%`));
    await deliver(blob, name);
    $('outNote').textContent = `${name} gerado, com ${fmt(blob.size / 1048576)} MB.`;
  } catch (err) {
    $('outNote').textContent = failure(err);
  } finally {
    busy = false;
    for (const b of buttons) b.disabled = false;
    draw();
  }
});

/* ---------- início ---------- */

async function start() {
  $('sheet').classList.add('none');
  const saved = await loadProject();
  if (saved) {
    try {
      for (const { id, blob, flat, opaque } of saved.arts) {
        const bmp = await createImageBitmap(blob);
        assets.set(id, { original: toCanvas(bmp, bmp.width, bmp.height), blob, flat, opaque });
      }
      state = { ...state, ...saved.state };
      state.arts = state.arts.map((a) => ({ edits: [], ...UNTOUCHED, ...a }));
      for (const [id, op] of saved.ops ?? []) ops.set(id, op);
      for (const [src, blob] of saved.pictures ?? []) {
        const bmp = await createImageBitmap(blob);
        objects.media.set(src, { blob, canvas: toCanvas(bmp, bmp.width, bmp.height) });
      }
      await fonts.restoreFonts();
      await Promise.race([Promise.all([...ops.values()].map(fonts.ready)), new Promise((ok) => setTimeout(ok, 6000))]);
      for (const art of state.arts) {
        settle(art);
        art.s ??= assets.get(art.id).base.width / art.w; // projetos salvos antes de existir a escala
      }
      refresh();
      return;
    } catch {
      assets.clear();
    }
  }
  await fonts.restoreFonts();
  await Promise.race([document.fonts.load('800 40px Archivo').catch(() => {}), new Promise((ok) => setTimeout(ok, 1500))]);
  for (const s of samples()) addArt(s.canvas, s);
  state.samples = true;
  selected = state.pieces[0].id;
  refresh();
}
initShell({
  view: () => ({ editing: Boolean(editing), tool, auto: state.auto, art: selectedArt(), name: selectedArt()?.name, zoomed: Math.round(zoomNow() * 100), sheet: `${fmt(state.sheetW)} × ${fmt(sheetLength())} cm` }),
  setTool,
  setZoom: (by) => setZoom(zoomNow() * by),
  openBlur,
  closeArt,
  arts: artView,
  hasObject: () => Boolean(chosen),
  duplicate: () => (chosen ? act('dup') : editing ? pill('Escolha antes o texto, a forma ou a imagem.') : $('dup').click()),
  remove: () => (editing && artView.dropNode() ? null : chosen ? act('del') : editing ? artView.clearSelection() : $('del').click()),
  act,
  canvasSize: () => openGrow(),
  newArt: () => newArt(),
  recipe: (r) => useRecipe(r),
  toggleArt: () => toggleArt(selectedArt().id),
  deselect: () => {
    selected = null;
    draw();
  },
  /** Seleciona a arte vizinha na lista de camadas. */
  step: (by) => {
    if (!state.arts.length) return;
    const at = state.arts.indexOf(selectedArt());
    const next = state.arts[at < 0 ? 0 : (at + by + state.arts.length) % state.arts.length];
    selected = state.pieces.find((p) => p.art === next.id).id;
    draw();
  },
});
syncTool();
start();
