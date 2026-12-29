// A arte aberta para retoque: zoom, seleção, corte e pincéis em cima dos pixels dela.
// Os retoques vão para quem abriu a arte (`host`), que os guarda e desfaz.

import * as pixels from './retouch.js';
import * as objects from './objects.js';
import * as pen from './pen.js';

const $ = (id) => document.getElementById(id);
const canvas = $('artCanvas');
const g = canvas.getContext('2d');
const MAX_ZOOM = 32;
const PRESSURE_MIN = 0.15;

export const LABELS = {
  brush: 'Pincel', eraser: 'Borracha', clone: 'Carimbo', heal: 'Recuperação', blur: 'Desfoque', sharpen: 'Nitidez', smudge: 'Borrar',
  dodge: 'Clarear', burn: 'Escurecer', sat: 'Saturar', desat: 'Dessaturar', fill: 'Preencher', clear: 'Apagar seleção', crop: 'Cortar',
  gauss: 'Desfoque gaussiano', motion: 'Desfoque de movimento', zoom: 'Desfoque de zoom',
  ...objects.TYPES,
};
export const ART_TOOLS = ['text', 'shape', 'pen', 'mask', 'select', 'crop', 'heal', 'brush', 'clone', 'eraser', 'bucket', 'focus', 'tone'];
/** Ferramentas que mostram as alças do objeto escolhido. */
const HANDLING = ['move', 'text', 'shape'];
const STROKES = ['heal', 'brush', 'clone', 'eraser', 'focus', 'tone'];

let host;
let art = null; // { canvas, width, height, name }
let zoom = 1;
let pan = { x: 0, y: 0 };
let tool = 'brush';
let sel = null;
let ants = null; // bordas da seleção
let draft = null; // forma sendo desenhada, em pontos da arte
let crop = null;
let source = null; // origem do carimbo
let offset = null;
let placing = false; // o próximo toque define a origem
let stroke = null;
let trail = null; // caminho da recuperação, mostrado até ela ser calculada
let mouse = null;

/** Opções de cada ferramenta. O tamanho nulo é escolhido conforme a arte. */
const options = {
  kind: { select: 'rect', focus: 'blur', tone: 'dodge', shape: 'rect', mask: 'hide' },
  mode: 'new',
  size: { mask: null, heal: null, brush: null, clone: null, eraser: null, focus: null, tone: null },
  hard: { mask: 1, heal: 0.8, brush: 1, clone: 0.8, eraser: 1, focus: 0.4, tone: 0.2 },
  opacity: { brush: 1, clone: 1, eraser: 1, bucket: 1, focus: 0.7, tone: 0.4 },
  tolerance: 32,
  contiguous: true,
  aligned: true,
  keep: true,
  range: 'mid',
  ratio: '',
};
export const colors = { front: '#000000', back: '#ffffff' };

const size = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });
const phone = () => matchMedia('(max-width: 760px)').matches;
const active = () => (host.panning() ? 'hand' : tool);
export const isOpen = () => Boolean(art);
/** O canvas mostrado, para quem abriu saber se ainda é o certo. */
export const shows = (c) => art?.canvas === c;
export const zoomPercent = () => Math.round(zoom * 100);
/** Onde a arte está na tela, para as réguas. */
export const place = () => {
  const box = canvas.getBoundingClientRect();
  return { left: box.left + pan.x, top: box.top + pan.y, zoom };
};
export const selection = () => sel;

/* ---------- vista ---------- */

export function fit() {
  const { w, h } = size();
  const room = phone() ? 16 : 56;
  zoom = Math.min((w - room) / art.width, (h - room) / art.height, 4);
  pan = { x: (w - art.width * zoom) / 2, y: (h - art.height * zoom) / 2 };
  changed();
}

export function setZoom(z, x = size().w / 2, y = size().h / 2) {
  const next = Math.max(0.02, Math.min(MAX_ZOOM, z));
  pan = { x: x - ((x - pan.x) * next) / zoom, y: y - ((y - pan.y) * next) / zoom };
  zoom = next;
  changed();
}
/** Leva o objeto escolhido para o meio da área visível. */
export function reveal() {
  const op = art && host.chosen();
  if (!op) return;
  const [x, y] = objects.spot(op, 0.5, 0.5);
  pan = { x: size().w / 2 - x * zoom, y: Math.max(60, size().h * 0.35) - y * zoom };
  changed();
}
export const zoomBy = (k) => setZoom(zoom * k);

function changed() {
  draw();
  host.moved();
}

let queued = false;
export function draw() {
  if (queued || !art) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (art) paint();
  });
}

let checker;
function backdrop() {
  const color = host.ground();
  if (color) return color;
  if (!checker) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 16;
    const t = tile.getContext('2d');
    t.fillStyle = '#ffffff';
    t.fillRect(0, 0, 16, 16);
    t.fillStyle = '#cfcfcf';
    t.fillRect(0, 0, 8, 8);
    t.fillRect(8, 8, 8, 8);
    checker = g.createPattern(tile, 'repeat');
  }
  return checker;
}

/** Linha visível sobre qualquer cor: escura embaixo, clara em cima. */
function twoTone(draw, dash = []) {
  g.setLineDash([]);
  g.strokeStyle = '#000b';
  g.lineWidth = 2.5;
  draw();
  g.setLineDash(dash);
  g.strokeStyle = '#fff';
  g.lineWidth = 1;
  draw();
  g.setLineDash([]);
}

const toScreen = ([x, y]) => [pan.x + x * zoom, pan.y + y * zoom];

function paint() {
  const { w, h } = size();
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  const [aw, ah] = [art.width * zoom, art.height * zoom];
  g.fillStyle = backdrop();
  g.fillRect(pan.x, pan.y, aw, ah);
  g.imageSmoothingEnabled = zoom < 3;
  g.imageSmoothingQuality = 'high';
  const over = host.overlay();
  if (over) drawLive(over, ratio, aw, ah);
  else g.drawImage(art.canvas, pan.x, pan.y, aw, ah);
  if (trail) drawTrail();
  if (crop) drawCrop(w, h);
  if (ants) drawAnts();
  if (draft) drawDraft();
  if (HANDLING.includes(tool)) drawObject();
  if (tool === 'clone' && source) drawSource();
  if (tool === 'pen') drawPen();
  if (tool === 'mask' && host.chosen()) drawFrame(host.chosen());
  if (mouse && [...STROKES, 'mask'].includes(active()) && !placing) {
    twoTone(() => {
      g.beginPath();
      g.arc(mouse.x, mouse.y, Math.max(1, (brushSize() * zoom) / 2), 0, 2 * Math.PI);
      g.stroke();
    });
  }
}

let sheet; // folha de rascunho do tamanho da tela
/** A arte com o objeto que está sendo mexido e os que ficam por cima dele. */
function drawLive(over, ratio, aw, ah) {
  sheet ??= document.createElement('canvas');
  sheet.width = canvas.width;
  sheet.height = canvas.height;
  const s = sheet.getContext('2d');
  s.imageSmoothingEnabled = zoom < 3;
  s.imageSmoothingQuality = 'high';
  s.drawImage(art.canvas, pan.x * ratio, pan.y * ratio, aw * ratio, ah * ratio);
  for (const op of over) objects.compose(s, op, { x: pan.x * ratio, y: pan.y * ratio, k: zoom * ratio });
  g.save();
  g.beginPath();
  g.rect(pan.x, pan.y, aw, ah);
  g.clip();
  g.drawImage(sheet, 0, 0, canvas.width / ratio, canvas.height / ratio);
  g.restore();
}

/* ---------- objetos: alças para mover, girar e dimensionar ---------- */

const HANDLES = [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
let guides = null; // linhas do centro, mostradas quando o objeto encaixa nelas

/** Alça de girar: fora da caixa, acima do meio do topo. */
function turnHandle(op) {
  const [x, y] = toScreen(objects.spot(op, 0.5, 0));
  const a = (op.rot * Math.PI) / 180;
  const gap = phone() ? 34 : 26;
  return [x + Math.sin(a) * gap, y - Math.cos(a) * gap];
}

function drawObject() {
  if (guides) {
    g.strokeStyle = '#ff4fa3';
    g.lineWidth = 1;
    g.beginPath();
    if (guides.x) g.rect(pan.x + (art.width * zoom) / 2, pan.y, 0, art.height * zoom);
    if (guides.y) g.rect(pan.x, pan.y + (art.height * zoom) / 2, art.width * zoom, 0);
    g.stroke();
  }
  const op = host.chosen();
  if (!op) return;
  drawFrame(op, true);
}
function drawFrame(op, grips = false) {
  const at = HANDLES.map(([u, v]) => toScreen(objects.spot(op, u, v)));
  const turn = turnHandle(op);
  const frame = () => {
    g.beginPath();
    for (const p of at.slice(0, 4)) g.lineTo(...p);
    g.closePath();
    if (grips) {
      g.moveTo(...at[4]);
      g.lineTo(...turn);
    }
    g.stroke();
  };
  g.strokeStyle = '#0008';
  g.lineWidth = 3;
  frame();
  g.strokeStyle = '#4a9cff';
  g.lineWidth = 1.5;
  frame();
  if (!grips) return;
  g.fillStyle = '#fff';
  const r = phone() ? 6 : 4.5;
  for (const p of [...sideRoom(at) ? at : at.slice(0, 4), turn]) {
    g.beginPath();
    if (p === turn) g.arc(...p, r + 1, 0, 2 * Math.PI);
    else g.rect(p[0] - r, p[1] - r, 2 * r, 2 * r);
    g.fill();
    g.stroke();
  }
}
/** Em objeto pequeno na tela, só os cantos aparecem: as alças do meio ficariam umas sobre as outras. */
const sideRoom = (at) => Math.min(Math.hypot(at[0][0] - at[1][0], at[0][1] - at[1][1]), Math.hypot(at[0][0] - at[3][0], at[0][1] - at[3][1])) > (phone() ? 60 : 36);

const hitObject = (at, slack) => host.objects().findLast(({ op }) => objects.contains(op, at.x, at.y, slack))?.id ?? null;

/** Começa a mover, girar ou dimensionar. Devolve a função que acompanha o ponteiro, ou null. */
function grabObject(p, e) {
  const op = host.chosen();
  if (!op) return null;
  const reach = e.pointerType === 'mouse' ? 9 : 22;
  const near = (q) => Math.hypot(q[0] - p.x, q[1] - p.y) <= reach;
  if (near(turnHandle(op))) {
    const [cx, cy] = toScreen(objects.spot(op, 0.5, 0.5));
    const first = Math.atan2(p.y - cy, p.x - cx);
    return follow((to, ev) => {
      let rot = op.rot + ((Math.atan2(to.y - cy, to.x - cx) - first) * 180) / Math.PI;
      const step = ev.shiftKey ? 15 : 45;
      const close = Math.round(rot / step) * step;
      if (ev.shiftKey || Math.abs(rot - close) < 2.5) rot = close;
      rot = Math.round(((((rot + 180) % 360) + 360) % 360 - 180) * 10) / 10;
      host.change(objects.pinned(op, { rot }));
    }, 'Girar');
  }
  const at = HANDLES.map(([u, v]) => toScreen(objects.spot(op, u, v)));
  const count = sideRoom(at) ? 8 : 4;
  const i = at.findIndex((q, k) => k < count && near(q));
  if (i < 0) return null;
  const [u, v] = HANDLES[i];
  const [pu, pv] = [1 - u, 1 - v]; // o canto oposto fica parado
  const box = objects.boxOf(op);
  const anchor = objects.spot(op, pu, pv);
  const from = objects.toLocal({ ...op, x: anchor[0], y: anchor[1] }, ...Object.values(toArt(p)));
  return follow((to, ev) => {
    const now = objects.toLocal({ ...op, x: anchor[0], y: anchor[1] }, ...Object.values(toArt(to)));
    const least = 4 / Math.max(box.w, box.h);
    let [kx, ky] = [1, 1];
    if (i >= 4) {
      if (u !== 0.5) kx = Math.max(least, now[0] / from[0]);
      else ky = Math.max(least, now[1] / from[1]);
    } else if (ev.shiftKey && op.t !== 'text') [kx, ky] = [Math.max(least, now[0] / from[0]), Math.max(least, now[1] / from[1])];
    else kx = ky = Math.max(least, (now[0] * from[0] + now[1] * from[1]) / (from[0] ** 2 + from[1] ** 2));
    host.change(objects.pinned(op, objects.scaled(op, kx, ky), pu, pv));
  }, 'Dimensionar');
}

/** Arrasta o objeto escolhido, encaixando no centro da arte. */
function moveObject(p) {
  const op = host.chosen();
  const from = toArt(p);
  const [cx, cy] = objects.spot(op, 0.5, 0.5);
  return follow((to, ev) => {
    const q = toArt(to);
    let [dx, dy] = [q.x - from.x, q.y - from.y];
    if (ev.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
    const [ox, oy] = [art.width / 2 - cx - dx, art.height / 2 - cy - dy];
    const near = 6 / zoom;
    guides = { x: Math.abs(ox) < near, y: Math.abs(oy) < near };
    if (guides.x) dx += ox;
    if (guides.y) dy += oy;
    host.change({ ...op, x: op.x + dx, y: op.y + dy });
  }, 'Mover');
}

/** Um arrasto só vale depois de sair um pouco do lugar; antes disso é um toque. */
function follow(use, label) {
  let start = null;
  let went = false;
  const run = (to, e) => {
    start ??= to;
    went ||= Math.hypot(to.x - start.x, to.y - start.y) > 3;
    if (went) use(to, e);
  };
  run.end = () => {
    guides = null;
    if (went) host.settle(label);
    return went;
  };
  run.drop = () => {
    guides = null;
    host.forget();
  };
  return run;
}

/** Desenha uma forma nova puxando de um canto ao outro. Um clique solto faz uma de tamanho médio. */
function drawShape(p) {
  const from = toArt(p);
  const kind = options.kind.shape;
  const side = Math.min(art.width, art.height) * 0.3;
  const flatKind = kind === 'line' ? 0.04 : { arrow: 0.5, ribbon: 0.3, balloon: 0.75 }[kind] ?? 1;
  const born = (x, y, w, h) => objects.make({ t: 'shape', kind, x, y, w, h, round: 0, color: colors.front });
  const run = (to, e) => {
    const q = toArt(to);
    let [w, h] = [Math.abs(q.x - from.x), Math.abs(q.y - from.y)];
    if (Math.hypot(w, h) * zoom < 6) return;
    if (kind === 'line') {
      // A linha segue o ponteiro em qualquer ângulo.
      const length = Math.hypot(w, h);
      let rot = (Math.atan2(q.y - from.y, q.x - from.x) * 180) / Math.PI;
      if (e.shiftKey) rot = Math.round(rot / 15) * 15;
      const a = (rot * Math.PI) / 180;
      const op = born(from.x + (Math.cos(a) * length) / 2, from.y + (Math.sin(a) * length) / 2, length, Math.max(3, side * 0.03));
      return host.create({ ...op, rot: Math.round(rot * 10) / 10 });
    }
    if (e.shiftKey) w = h = Math.max(w, h);
    [w, h] = [Math.max(w, 2), Math.max(h, 2)];
    host.create(born(from.x + (Math.sign(q.x - from.x) || 1) * w / 2, from.y + (Math.sign(q.y - from.y) || 1) * h / 2, w, h));
  };
  run.end = () => {
    if (!host.creating()) host.create(born(from.x, from.y, side, side * flatKind));
    host.settle(objects.SHAPES[kind]);
    host.handTo('move');
  };
  run.drop = () => host.forget();
  return run;
}

/* ---------- caneta ---------- */

let path = null; // pontos do desenho em andamento, nas medidas da arte
let nodeAt = null; // ponto escolhido no desenho pronto

const penOp = () => {
  const op = host.chosen();
  return op?.kind === 'path' ? op : null;
};
const lineTo = (a, b) => g.bezierCurveTo(...toScreen([a.ox, a.oy]), ...toScreen([b.ix, b.iy]), ...toScreen([b.x, b.y]));
const dot = (p, r, on, round = false) => {
  g.beginPath();
  if (round) g.arc(...p, r, 0, 2 * Math.PI);
  else g.rect(p[0] - r, p[1] - r, 2 * r, 2 * r);
  g.fillStyle = on ? '#4a9cff' : '#fff';
  g.fill();
  g.strokeStyle = on ? '#fff' : '#4a9cff';
  g.stroke();
};

function drawPen() {
  const op = !path && penOp();
  const nodes = path ?? (op && objects.nodesOf(op));
  if (!nodes?.length) return;
  const on = path ? nodes.length - 1 : nodeAt;
  twoTone(() => {
    g.beginPath();
    g.moveTo(...toScreen([nodes[0].x, nodes[0].y]));
    for (const [a, b] of pen.segments(nodes, op?.closed)) lineTo(a, b);
    g.stroke();
  });
  if (path && mouse && !drag) {
    const q = toArt(mouse);
    twoTone(() => {
      g.beginPath();
      g.moveTo(...toScreen([nodes[on].x, nodes[on].y]));
      lineTo(nodes[on], pen.corner(q.x, q.y));
      g.stroke();
    }, [4, 4]);
  }
  const r = phone() ? 6 : 4.5;
  g.lineWidth = 1.5;
  const n = nodes[on];
  if (n && !pen.isCorner(n)) {
    const [c, i, o] = [[n.x, n.y], [n.ix, n.iy], [n.ox, n.oy]].map(toScreen);
    twoTone(() => {
      g.beginPath();
      g.moveTo(...i);
      g.lineTo(...c);
      g.lineTo(...o);
      g.stroke();
    });
    g.lineWidth = 1.5;
    dot(i, r - 0.5, false, true);
    dot(o, r - 0.5, false, true);
  }
  nodes.forEach((m, k) => dot(toScreen([m.x, m.y]), r, k === on, path && k === 0 && nodes.length > 1));
}

/** Termina o desenho em andamento. Menos de dois pontos não forma nada. */
export function finishPen(closed = false) {
  const nodes = path;
  path = null;
  syncPen();
  if (!nodes || nodes.length < 2) return draw();
  const thick = Math.max(2, Math.round(Math.min(art.width, art.height) / 70));
  const seed = objects.make({ t: 'shape', kind: 'path', x: 0, y: 0, w: 1, h: 1, thick, color: colors.front });
  host.create(objects.withNodes(seed, nodes, closed));
  host.settle('Caneta');
  nodeAt = null;
}
export function cancelPen() {
  path = null;
  syncPen();
  draw();
}
/** Desfazer durante o desenho tira só o último ponto. Devolve se havia desenho. */
export function undoPoint() {
  if (!path) return false;
  path.pop();
  if (!path.length) path = null;
  syncPen();
  draw();
  return true;
}
/** Apaga o ponto escolhido. Devolve false se não havia um. */
export function dropNode() {
  if (undoPoint()) return true;
  const op = tool === 'pen' && penOp();
  if (!op || nodeAt === null) return false;
  if (op.nodes.length <= 2) return false;
  host.change(objects.withNodes(op, objects.nodesOf(op).filter((_, i) => i !== nodeAt)));
  nodeAt = null;
  host.settle('Apagar ponto');
  syncPen();
  return true;
}
function smoothNode() {
  const op = penOp();
  if (!op || nodeAt === null) return;
  host.change(objects.withNodes(op, pen.toggleSmooth(objects.nodesOf(op), nodeAt, op.closed)));
  host.settle('Canto ou curva');
}
export function syncPen() {
  const op = !path && penOp();
  if (!op || nodeAt >= op.nodes.length) nodeAt = null;
  $('penDraw').hidden = !path;
  $('penEdit').hidden = !op || nodeAt === null;
  $('penHint').hidden = Boolean(path) || nodeAt !== null;
  $('penHint').textContent = op ? 'Toque em um ponto para mexer nele, na linha para criar outro, ou fora para desenhar de novo.' : 'Toque para cantos vivos. Toque e arraste para curvas.';
}

function startPen(p, e) {
  const reach = e.pointerType === 'mouse' ? 9 : 22;
  const near = (x, y) => Math.hypot(...toScreen([x, y]).map((v, i) => v - [p.x, p.y][i])) <= reach;
  const at = toArt(p);
  if (!path && penOp()) {
    const op = penOp();
    const nodes = objects.nodesOf(op);
    const n = nodes[nodeAt];
    let part = null;
    if (n && !pen.isCorner(n)) part = near(n.ox, n.oy) ? 'o' : near(n.ix, n.iy) ? 'i' : null;
    if (!part) {
      const i = nodes.findIndex((m) => near(m.x, m.y));
      const spot = i < 0 && pen.nearest(nodes, op.closed, at.x, at.y);
      if (i >= 0) nodeAt = i;
      else if (spot && spot.d * zoom <= reach) {
        nodeAt = spot.i + 1;
        host.change(objects.withNodes(op, pen.insert(nodes, spot.i, spot.t)));
        host.settle('Novo ponto');
        syncPen();
        return null;
      } else {
        nodeAt = null;
        host.choose(null);
      }
    }
    syncPen();
    draw();
    if (nodeAt !== null) {
      const from = nodes[nodeAt];
      return follow((to, ev) => {
        const q = toArt(to);
        const moved = { ...from };
        if (!part) for (const [x, y] of [['x', 'y'], ['ix', 'iy'], ['ox', 'oy']]) [moved[x], moved[y]] = [from[x] + q.x - from.x, from[y] + q.y - from.y];
        else {
          const other = part === 'o' ? 'i' : 'o';
          [moved[`${part}x`], moved[`${part}y`]] = [q.x, q.y];
          // As duas alças andam juntas; com Alt, só a puxada.
          if (!ev.altKey) [moved[`${other}x`], moved[`${other}y`]] = [2 * from.x - q.x, 2 * from.y - q.y];
        }
        host.change(objects.withNodes(op, nodes.map((m, i) => (i === nodeAt ? moved : m))));
      }, 'Mexer no ponto');
    }
  }
  if (path?.length > 1 && near(path[0].x, path[0].y)) {
    finishPen(true);
    return null;
  }
  if (!path) host.choose(null);
  let { x, y } = at;
  const last = path?.at(-1);
  if (last && e.shiftKey) {
    // Shift: só em ângulos de 45 graus.
    const a = (Math.round(Math.atan2(y - last.y, x - last.x) / (Math.PI / 4)) * Math.PI) / 4;
    const d = Math.hypot(x - last.x, y - last.y);
    [x, y] = [last.x + Math.cos(a) * d, last.y + Math.sin(a) * d];
  }
  (path ??= []).push(pen.corner(x, y));
  const count = path.length;
  syncPen();
  draw();
  const pull = (to) => {
    if (Math.hypot(to.x - p.x, to.y - p.y) < 5 || path?.length !== count) return;
    const q = toArt(to);
    path[count - 1] = { x, y, ox: q.x, oy: q.y, ix: 2 * x - q.x, iy: 2 * y - q.y };
    draw();
  };
  pull.drop = undoPoint; // virou zoom com dois dedos
  return pull;
}

/* ---------- pincel da máscara ---------- */

function startMask(p) {
  const op = host.chosen();
  if (!op) {
    host.say('Escolha antes, com a ferramenta Mover, o objeto que vai ganhar a máscara.');
    return null;
  }
  const mask = op.mask ?? objects.emptyMask(); // invertida, esconder na tela é marcar na máscara
  const pts = [];
  const box = objects.boxOf(op);
  const stroke = { show: (options.kind.mask === 'show') !== mask.invert, size: brushSize() / box.w, hard: options.hard.mask };
  const run = (to) => {
    const q = toArt(to);
    pts.push(...objects.toUnit(op, q.x, q.y).map((v) => Math.round(v * 1e5) / 1e5));
    host.change({ ...op, mask: { ...mask, off: false, strokes: [...mask.strokes, { ...stroke, pts: pts.slice() }] } });
  };
  run.end = () => host.settle(options.kind.mask === 'show' ? 'Mostrar com a máscara' : 'Esconder com a máscara');
  run.drop = () => host.forget();
  run(p);
  return run;
}
/** Deixa à vista só a parte selecionada do objeto escolhido. */
export function maskSelection() {
  const op = host.chosen();
  if (!op) return host.say('Escolha antes, com a ferramenta Mover, o objeto que vai ganhar a máscara.');
  if (!sel) return host.say('Selecione antes a parte que deve continuar aparecendo.');
  const { x, y, w, h, runs } = sel;
  host.change({ ...op, mask: objects.maskFrom(op, { x, y, w, h, runs }) });
  setSelection(null);
  host.settle('Máscara da seleção');
}

function drawTrail() {
  g.strokeStyle = '#ff3b6ba0';
  g.lineCap = g.lineJoin = 'round';
  g.lineWidth = brushSize() * zoom;
  g.beginPath();
  for (const p of trail) g.lineTo(...toScreen(p));
  if (trail.length === 1) g.lineTo(...toScreen([trail[0][0] + 0.01, trail[0][1]]));
  g.stroke();
  g.lineCap = g.lineJoin = 'miter';
}

let march = 0;
function drawAnts() {
  g.beginPath();
  for (let i = 0; i < ants.length; i += 4) {
    g.moveTo(pan.x + ants[i] * zoom, pan.y + ants[i + 1] * zoom);
    g.lineTo(pan.x + ants[i + 2] * zoom, pan.y + ants[i + 3] * zoom);
  }
  g.lineWidth = 1.2;
  g.strokeStyle = '#000';
  g.stroke();
  g.strokeStyle = '#fff';
  g.setLineDash([5, 5]);
  g.lineDashOffset = -march;
  g.stroke();
  g.setLineDash([]);
  g.lineDashOffset = 0;
}
// A borda da seleção anda, para não se confundir com a arte. Seleções muito recortadas ficam paradas.
setInterval(() => {
  if (!art || !ants || ants.length > 24000 || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  march = (march + 1) % 10;
  draw();
}, 120);

function drawDraft() {
  const kind = options.kind.select;
  const points = draft.map(toScreen);
  twoTone(() => {
    g.beginPath();
    if (kind === 'lasso') {
      for (const p of points) g.lineTo(...p);
      g.closePath();
    } else {
      const [[ax, ay], [bx, by]] = [points[0], points.at(-1)];
      if (kind === 'rect') g.rect(ax, ay, bx - ax, by - ay);
      else g.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2, 0, 0, 2 * Math.PI);
    }
    g.stroke();
  }, [5, 4]);
}

function drawSource() {
  const at = stroke && offset && mouse ? [(mouse.x - pan.x) / zoom + offset.dx, (mouse.y - pan.y) / zoom + offset.dy] : [source.x, source.y];
  const [x, y] = toScreen(at);
  twoTone(() => {
    g.beginPath();
    g.moveTo(x - 9, y);
    g.lineTo(x + 9, y);
    g.moveTo(x, y - 9);
    g.lineTo(x, y + 9);
    g.stroke();
  });
}

/* ---------- corte ---------- */

function drawCrop(w, h) {
  const [x, y] = toScreen([crop.x, crop.y]);
  const [cw, ch] = [crop.w * zoom, crop.h * zoom];
  g.fillStyle = '#000000a0';
  g.beginPath();
  g.rect(0, 0, w, h);
  g.rect(x, y, cw, ch);
  g.fill('evenodd');
  g.strokeStyle = '#ffffff70';
  g.lineWidth = 1;
  g.beginPath();
  for (const k of [1 / 3, 2 / 3]) {
    g.moveTo(x + cw * k, y);
    g.lineTo(x + cw * k, y + ch);
    g.moveTo(x, y + ch * k);
    g.lineTo(x + cw, y + ch * k);
  }
  g.stroke();
  twoTone(() => g.strokeRect(x, y, cw, ch));
  g.fillStyle = '#fff';
  g.strokeStyle = '#000';
  for (const [hx, hy] of handles()) {
    const [sx, sy] = toScreen([crop.x + crop.w * hx, crop.y + crop.h * hy]);
    g.fillRect(sx - 5, sy - 5, 10, 10);
    g.strokeRect(sx - 5, sy - 5, 10, 10);
  }
}
const handles = () => [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
const ratioOf = () => (options.ratio === 'art' ? art.width / art.height : Number(options.ratio) || 0);

function startCrop() {
  const box = sel ?? art.box();
  crop = { x: box.x, y: box.y, w: box.w, h: box.h };
  holdRatio([1, 1]);
  crop.x += (box.w - crop.w) / 2;
  crop.y += (box.h - crop.h) / 2;
  draw();
}

/** Mantém a proporção pedida, com o canto oposto ao arrastado parado, sem sair da arte. */
function holdRatio([hx, hy]) {
  const r = ratioOf();
  if (r) {
    const right = crop.x + crop.w;
    const bottom = crop.y + crop.h;
    if (hy === 0.5 || (hx !== 0.5 && crop.w / crop.h <= r)) crop.h = crop.w / r;
    else crop.w = crop.h * r;
    const over = Math.max(crop.w / (hx === 0 ? right : art.width - crop.x), crop.h / (hy === 0 ? bottom : art.height - crop.y), 1);
    crop.w /= over;
    crop.h /= over;
    if (hx === 0) crop.x = right - crop.w;
    if (hy === 0) crop.y = bottom - crop.h;
  }
}

function dragCrop(at, e) {
  const [x, y] = [at.x, at.y];
  const reach = (e.pointerType === 'mouse' ? 12 : 26) / zoom;
  const near = handles()
    .map((k) => ({ k, d: Math.hypot(crop.x + crop.w * k[0] - x, crop.y + crop.h * k[1] - y) }))
    .sort((a, b) => a.d - b.d)[0];
  const was = { ...crop };
  if (near.d <= reach) {
    const [hx, hy] = near.k;
    return (to) => {
      const left = hx === 0 ? Math.max(0, Math.min(was.x + was.w - 2, to.x)) : was.x;
      const top = hy === 0 ? Math.max(0, Math.min(was.y + was.h - 2, to.y)) : was.y;
      const right = hx === 1 ? Math.min(art.width, Math.max(was.x + 2, to.x)) : was.x + was.w;
      const bottom = hy === 1 ? Math.min(art.height, Math.max(was.y + 2, to.y)) : was.y + was.h;
      crop = { x: left, y: top, w: right - left, h: bottom - top };
      holdRatio([hx, hy]);
    };
  }
  if (x > crop.x && y > crop.y && x < crop.x + crop.w && y < crop.y + crop.h) {
    return (to) => {
      crop.x = Math.max(0, Math.min(art.width - crop.w, was.x + to.x - x));
      crop.y = Math.max(0, Math.min(art.height - crop.h, was.y + to.y - y));
    };
  }
  return null;
}

export function applyCrop() {
  if (!crop) return;
  const [x, y] = [Math.round(crop.x), Math.round(crop.y)];
  const op = { t: 'crop', x, y, w: Math.max(1, Math.round(crop.x + crop.w) - x), h: Math.max(1, Math.round(crop.y + crop.h) - y) };
  setSelection(null);
  host.apply(op);
  startCrop();
}
export const cropToSelection = () => {
  if (!sel) return;
  const { x, y, w, h } = sel;
  host.apply({ t: 'crop', x, y, w, h });
  setSelection(null);
};

/* ---------- seleção ---------- */

export function setSelection(next) {
  sel = next;
  ants = sel && pixels.outlineOf(sel);
  host.selected(Boolean(sel));
  draw();
}
export const selectAll = () => setSelection(pixels.selectionFrom(new Uint8Array(art.width * art.height).fill(1), art.width, art.height));
export const invertSelection = () => setSelection(sel ? pixels.invert(sel, art.width, art.height) : null);
export const growSelection = (by) => sel && setSelection(pixels.growSelection(sel, by, art.width, art.height));
/** Seleciona o que está visível na arte. */
export function selectVisible() {
  const { data } = host.image();
  const mask = new Uint8Array(art.width * art.height);
  for (let p = 0; p < mask.length; p++) mask[p] = data[p * 4 + 3] > 127 ? 1 : 0;
  setSelection(pixels.selectionFrom(mask, art.width, art.height));
}

export function clearSelection() {
  if (!sel) return host.say('Selecione antes a área que quer apagar.');
  host.apply({ t: 'clear', sel });
}
export function fillSelection() {
  if (!sel) return host.say('Selecione antes a área que quer preencher.');
  host.apply({ t: 'fill', color: colors.front, opacity: 1, sel });
}

/* ---------- pincéis ---------- */

export const brushSize = () => (options.size[tool] ??= Math.max(6, Math.round(Math.max(art.width, art.height) * (tool === 'heal' ? 0.03 : 0.05))));
const round = (n) => Math.round(n * 10) / 10;

function strokeOp(at) {
  const base = { size: brushSize(), hard: options.hard[tool], opacity: options.opacity[tool], ...(sel && { sel }) };
  if (tool === 'brush') return { t: 'brush', ...base, color: colors.front };
  if (tool === 'eraser') return { t: 'eraser', ...base };
  if (tool === 'heal') return { t: 'heal', ...base };
  if (tool === 'focus') return { t: options.kind.focus, ...base, keep: options.keep, radius: Math.max(1.5, Math.min(24, base.size / (options.kind.focus === 'blur' ? 10 : 24))) };
  if (tool === 'tone') return { t: options.kind.tone, ...base, range: options.range };
  if (!source) {
    host.say('Antes, defina de onde copiar: toque em "Definir origem" ou use Alt e clique.');
    return null;
  }
  if (!offset || !options.aligned) offset = { dx: Math.round(source.x - at.x), dy: Math.round(source.y - at.y) };
  return { t: 'clone', ...base, ...offset };
}

function startStroke(at, pressure) {
  const op = strokeOp(at);
  if (!op) return;
  stroke = host.begin(op);
  stroke.op.pts = [];
  if (tool === 'heal') trail = [];
  extend(at, pressure);
}

function extend(at, pressure) {
  const point = [round(at.x), round(at.y), Math.round(pressure * 100) / 100];
  stroke.op.pts.push(...point);
  stroke.add(...point);
  trail?.push(point);
  host.touched(stroke.take());
  draw();
}

function endStroke() {
  const done = stroke;
  stroke = null;
  done.end();
  trail = null;
  host.touched(done.take());
  host.finish(done);
  draw();
}

function cancelStroke() {
  if (!stroke) return;
  host.cancel(stroke);
  stroke = trail = null;
  draw();
}

const pick = (at) => {
  const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
  if (x < 0 || y < 0 || x >= art.width || y >= art.height) return;
  const i = (y * art.width + x) * 4;
  const { data } = host.image();
  if (data[i + 3] < 8) return host.say('Aqui a arte está transparente.');
  setColor('front', `#${[0, 1, 2].map((k) => data[i + k].toString(16).padStart(2, '0')).join('')}`);
};

function wand(at, use) {
  const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
  if (x < 0 || y < 0 || x >= art.width || y >= art.height) return;
  use(pixels.wandMask(host.image(), x, y, options.tolerance, options.contiguous));
}

/* ---------- ponteiro ---------- */

const fingers = new Map();
let pinch = null;
let drag = null; // função que recebe cada novo ponto

const here = (e) => {
  const box = canvas.getBoundingClientRect();
  return { x: e.clientX - box.left, y: e.clientY - box.top };
};
const toArt = (p) => ({ x: (p.x - pan.x) / zoom, y: (p.y - pan.y) / zoom });
const pressureOf = (e) => (e.pointerType === 'pen' && e.pressure ? Math.max(PRESSURE_MIN, e.pressure) : 1);
const spread = () => {
  const [a, b] = [...fingers.values()];
  return { gap: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

canvas.addEventListener('pointerdown', (e) => {
  if (!art || e.button > 1) return;
  e.preventDefault();
  const typing = host.typing(); // o toque fora da caixa só termina o texto
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(e.pointerId);
  const p = here(e);
  fingers.set(e.pointerId, p);
  mouse = e.pointerType === 'touch' ? null : p;
  if (fingers.size === 2) {
    // O segundo dedo vira zoom, e o que o primeiro começou é descartado.
    cancelStroke();
    drag?.drop?.();
    draft = drag = null;
    pinch = { ...spread(), zoom };
    draw();
    return;
  }
  if (fingers.size > 2) return;
  const at = toArt(p);
  const now = e.button === 1 ? 'hand' : active();
  if (now === 'hand') {
    const from = { ...pan };
    drag = (to) => {
      pan = { x: from.x + to.x - p.x, y: from.y + to.y - p.y };
      changed();
    };
  } else if (HANDLING.includes(now)) {
    const slack = e.pointerType === 'mouse' ? 2 / zoom : 10 / zoom;
    drag = grabObject(p, e);
    if (drag) return drag(p, e);
    if (now === 'shape') drag = drawShape(p);
    else {
      const id = hitObject(at, slack);
      const again = id && id === host.chosenId();
      host.choose(id);
      if (id) {
        const pull = moveObject(p);
        drag = (to, ev) => pull(to, ev);
        drag.drop = pull.drop;
        drag.end = () => {
          if (!pull.end() && (now === 'text' || (again && e.pointerType !== 'mouse'))) host.type();
        };
        drag(p, e);
      } else if (now === 'text' && typing) drag = null;
      else if (now === 'text') drag = Object.assign(() => {}, { end: () => host.write(at) });
      else {
        const from = { ...pan };
        drag = (to) => {
          pan = { x: from.x + to.x - p.x, y: from.y + to.y - p.y };
          changed();
        };
      }
    }
  } else if (now === 'pen') drag = startPen(p, e);
  else if (now === 'mask') drag = startMask(p);
  else if (now === 'zoom') setZoom(e.altKey ? zoom / 1.6 : zoom * 1.6, p.x, p.y);
  else if (now === 'pick' || (now === 'brush' && e.altKey)) pick(at);
  else if (now === 'clone' && (e.altKey || placing)) {
    source = at;
    offset = null;
    setPlacing(false);
    draw();
  } else if (now === 'bucket') {
    wand(at, (mask) => {
      const area = pixels.combine(sel, mask, sel ? 'and' : 'new', art.width, art.height);
      if (area) host.apply({ t: 'fill', color: colors.front, opacity: options.opacity.bucket, sel: area }, 'Balde');
    });
  } else if (now === 'crop') {
    const pull = crop && dragCrop(at, e);
    drag = pull && ((to) => (pull(toArt(to)), draw()));
  } else if (now === 'select') {
    const mode = e.shiftKey ? 'add' : e.altKey ? 'sub' : options.mode;
    if (options.kind.select === 'wand') wand(at, (mask) => setSelection(pixels.combine(sel, mask, mode, art.width, art.height)));
    else {
      draft = [[at.x, at.y]];
      drag = (to) => {
        const q = toArt(to);
        if (options.kind.select === 'lasso') draft.push([q.x, q.y]);
        else draft = [draft[0], [q.x, q.y]];
        draw();
      };
      drag.end = () => {
        const points = draft;
        draft = null;
        const moved = Math.max(...points.map((q) => Math.hypot(q[0] - at.x, q[1] - at.y))) * zoom;
        // Um clique solto tira a seleção, como nos editores de imagem.
        if (moved < 4) return mode === 'new' ? setSelection(null) : draw();
        setSelection(pixels.combine(sel, pixels.shapeMask(options.kind.select, points, art.width, art.height), mode, art.width, art.height));
      };
    }
  } else if (STROKES.includes(now)) startStroke(at, pressureOf(e));
});

canvas.addEventListener('pointermove', (e) => {
  if (!art) return;
  const p = here(e);
  if (e.pointerType !== 'touch') mouse = p;
  if (!fingers.has(e.pointerId)) return draw();
  fingers.set(e.pointerId, p);
  if (pinch) {
    if (fingers.size < 2) return;
    const now = spread();
    pan.x += now.x - pinch.x;
    pan.y += now.y - pinch.y;
    Object.assign(pinch, { x: now.x, y: now.y });
    return setZoom((pinch.zoom * now.gap) / pinch.gap, now.x, now.y);
  }
  if (stroke) {
    if (e.pointerType === 'touch') mouse = p;
    const steps = e.getCoalescedEvents?.() ?? [];
    for (const s of steps.length ? steps : [e]) extend(toArt(here(s)), pressureOf(s));
  } else drag?.(p, e);
});

function release(e, cancelled) {
  if (!fingers.delete(e.pointerId)) return;
  if (e.pointerType === 'touch') mouse = null;
  if (pinch) {
    if (!fingers.size) pinch = null;
    return;
  }
  if (stroke) {
    if (cancelled) cancelStroke();
    else endStroke();
  }
  const { end, drop } = drag ?? {};
  drag = null;
  if (cancelled) {
    draft = null;
    drop?.();
  }
  else end?.();
  draw();
}
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
canvas.addEventListener('dblclick', () => art && tool === 'move' && host.chosen()?.t === 'text' && host.type());
canvas.addEventListener('pointerleave', () => {
  mouse = null;
  draw();
});
canvas.addEventListener(
  'wheel',
  (e) => {
    if (!art) return;
    e.preventDefault();
    const p = here(e);
    if (e.shiftKey) {
      pan.x -= e.deltaY || e.deltaX;
      changed();
    } else setZoom(zoom * Math.exp(-(e.deltaMode ? e.deltaY * 30 : e.deltaY) / 500), p.x, p.y);
  },
  { passive: false },
);
new ResizeObserver(() => art && changed()).observe(canvas);

/* ---------- barra de opções ---------- */

/** Tamanho em escala de potência: precisão nos pequenos, alcance nos grandes. */
const toSize = (v) => Math.max(1, Math.round((v / 100) ** 2.2 * 1000));
const fromSize = (s) => 100 * (s / 1000) ** (1 / 2.2);

export function syncOptions() {
  if (!art) return;
  if (STROKES.includes(tool) || tool === 'mask') {
    $('brushSize').value = fromSize(brushSize());
    if (document.activeElement !== $('brushPx')) $('brushPx').value = brushSize();
    $('brushHard').value = options.hard[tool] * 100;
  }
  if (tool in options.opacity) {
    $('brushForce').value = options.opacity[tool] * 100;
    $('forceText').textContent = tool === 'focus' || tool === 'tone' ? 'Força' : 'Opacidade';
  }
  for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', options.kind[b.closest('[data-for]').dataset.for] === b.dataset.kind);
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', options.mode === b.dataset.mode);
  $('rangeBox').hidden = !['dodge', 'burn'].includes(options.kind.tone);
  $('wandBox').hidden = !(tool === 'bucket' || (tool === 'select' && options.kind.select === 'wand'));
  $('tolerance').value = options.tolerance;
  $('contiguous').checked = options.contiguous;
  $('keepEdge').checked = options.keep;
  $('aligned').checked = options.aligned;
  $('toneRange').value = options.range;
  $('shapeKind').value = options.kind.shape;
  $('cropRatio').value = options.ratio;
  setPlacing(placing);
  syncPen();
  $('frontColor').value = colors.front;
  $('backColor').value = colors.back;
}

function setPlacing(on) {
  placing = on;
  $('setSource').setAttribute('aria-pressed', on);
  if (on) host.say('Toque no ponto da arte que você quer copiar.');
  else host.say('');
}

export function setColor(which, value) {
  colors[which] = value;
  syncOptions();
}
export function swapColors() {
  [colors.front, colors.back] = [colors.back, colors.front];
  $('frontColor').value = colors.front;
  $('backColor').value = colors.back;
}
export function resetColors() {
  Object.assign(colors, { front: '#000000', back: '#ffffff' });
  syncOptions();
}
export function nudgeSize(k) {
  if (!art || !(STROKES.includes(tool) || tool === 'mask')) return;
  const now = brushSize();
  options.size[tool] = Math.max(1, Math.min(1000, k > 1 ? Math.max(now + 1, Math.round(now * k)) : Math.min(now - 1, Math.round(now * k))));
  syncOptions();
  draw();
}
export function setKind(group, kind) {
  options.kind[group] = kind;
  syncOptions();
  draw();
}
export const kindOf = (group) => options.kind[group];

export function setTool(name) {
  cancelStroke();
  if (name !== tool) finishPen();
  draft = nodeAt = null;
  tool = name;
  placing = false;
  if (!art) return;
  crop = null;
  if (name === 'crop') {
    if (phone()) fit(); // para as alças ficarem todas à vista
    startCrop();
  }
  canvas.dataset.tool = active();
  syncOptions();
  draw();
}

/* ---------- abrir e fechar ---------- */

export function open(given) {
  const same = art && art.id === given.id && art.width === given.width && art.height === given.height;
  art = given;
  if (same) return draw();
  Object.assign(options.size, { mask: null, heal: null, brush: null, clone: null, eraser: null, focus: null, tone: null });
  source = offset = null;
  setSelection(null);
  fit();
}

/** Esquece seleção e origem do carimbo, que valiam para o tamanho antigo da arte. */
export function clearMarks() {
  source = offset = crop = null;
  setSelection(null);
}

export function close() {
  cancelStroke();
  art = crop = draft = source = offset = sel = ants = null;
  host.selected(false);
}
/** Interrompe o traço antes de o histórico andar. */
export const interrupt = cancelStroke;

export function init(given) {
  host = given;
  for (const b of document.querySelectorAll('[data-kind]')) b.addEventListener('click', () => setKind(b.closest('[data-for]').dataset.for, b.dataset.kind));
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      options.mode = b.dataset.mode;
      syncOptions();
    });
  }
  const live = (id, use) => $(id).addEventListener('input', () => (use($(id)), draw()));
  live('brushSize', (el) => (($('brushPx').value = options.size[tool] = toSize(el.value))));
  live('brushPx', (el) => {
    const v = Math.round(Number(el.value.replace(',', '.')));
    if (v >= 1 && v <= 1000) $('brushSize').value = fromSize((options.size[tool] = v));
  });
  $('brushPx').addEventListener('blur', syncOptions);
  live('brushHard', (el) => (options.hard[tool] = el.value / 100));
  live('brushForce', (el) => (options.opacity[tool] = el.value / 100));
  live('tolerance', (el) => (options.tolerance = Number(el.value)));
  live('contiguous', (el) => (options.contiguous = el.checked));
  live('keepEdge', (el) => (options.keep = el.checked));
  live('aligned', (el) => ((options.aligned = el.checked), (offset = null)));
  live('toneRange', (el) => (options.range = el.value));
  live('frontColor', (el) => (colors.front = el.value));
  live('backColor', (el) => (colors.back = el.value));
  $('cropRatio').addEventListener('change', () => {
    options.ratio = $('cropRatio').value;
    if (crop) startCrop();
  });
  $('setSource').addEventListener('click', () => setPlacing(!placing));
  $('swapColors').addEventListener('click', swapColors);
  $('penDone').addEventListener('click', () => finishPen());
  $('penClose').addEventListener('click', () => finishPen(true));
  $('penBack').addEventListener('click', undoPoint);
  $('penSmooth').addEventListener('click', smoothNode);
  $('penDrop').addEventListener('click', dropNode);
  $('selMask').addEventListener('click', maskSelection);
  $('cropGo').addEventListener('click', applyCrop);
  $('selClear').addEventListener('click', clearSelection);
  $('selFill').addEventListener('click', fillSelection);
  $('selInvert').addEventListener('click', invertSelection);
  $('selNone').addEventListener('click', () => setSelection(null));
  $('selCrop').addEventListener('click', cropToSelection);
  canvas.addEventListener('keydown', (e) => {
    if (!art) return;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const op = HANDLING.includes(tool) && host.chosen();
    if (path && e.key === 'Enter') finishPen();
    else if (path && e.key === 'Escape') cancelPen();
    else if (arrow && op) {
      const by = (e.shiftKey ? 10 : 1) * Math.max(1, Math.round(1 / zoom));
      host.change({ ...op, x: op.x + arrow[0] * by, y: op.y + arrow[1] * by });
      host.settle('Mover');
    } else if (e.key === 'Enter' && op?.t === 'text') host.type();
    else if (e.key === 'Escape' && op) host.choose(null);
    else if (e.key === 'Enter' && crop) applyCrop();
    else if (e.key === 'Escape') {
      cancelStroke();
      if (placing) setPlacing(false);
      else if (crop) startCrop();
      else if (sel) setSelection(null);
    } else return;
    e.preventDefault();
  });
}
