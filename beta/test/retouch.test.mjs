import assert from 'node:assert/strict';
import test from 'node:test';
import * as r from '../js/retouch.js';

const W = 300;
const H = 200;
/** Degradê com textura, opaco. */
function picture() {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const n = ((x * 7 + y * 13) % 11) - 5;
      data.set([80 + x / 3 + n, 120 + y / 3 + n, 90 + n, 255], i);
    }
  }
  return { data, width: W, height: H };
}
const px = (img, x, y) => [...img.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
const line = [40, 100, 1, 150, 90, 1, 250, 110, 1];
const OPS = [
  { t: 'brush', color: '#ff0000', size: 30, hard: 0.5, opacity: 0.7, pts: line },
  { t: 'eraser', size: 30, hard: 1, pts: line },
  { t: 'clone', dx: 0, dy: -50, size: 30, hard: 1, pts: line },
  { t: 'heal', size: 20, hard: 0.8, pts: [140, 90, 1, 160, 95, 1] },
  { t: 'blur', size: 40, radius: 5, keep: true, pts: line },
  { t: 'sharpen', size: 40, radius: 3, pts: line },
  { t: 'smudge', size: 30, opacity: 0.8, pts: line },
  { t: 'dodge', size: 30, opacity: 0.5, range: 'mid', pts: line },
  { t: 'burn', size: 30, opacity: 0.5, range: 'dark', pts: line },
  { t: 'desat', size: 30, opacity: 1, pts: line },
  { t: 'fill', color: '#00ff00', sel: { x: 10, y: 10, w: 20, h: 1, runs: Int32Array.from([0, 0, 20]) } },
  { t: 'crop', x: 50, y: 40, w: 100, h: 80 },
  { t: 'gauss', radius: 6, keep: true },
  { t: 'motion', radius: 20, angle: 30, keep: true },
  { t: 'zoom', radius: 20, keep: true },
];

test('todo retoque muda a arte, sai igual ao ser refeito e volta ao desfazer', () => {
  const clean = picture();
  for (const op of OPS) {
    const a = picture();
    const before = r.applyOp(a, op);
    assert.notDeepEqual(a.data, clean.data, op.t);
    const b = picture();
    r.applyOp(b, op);
    assert.deepEqual(a.data, b.data, op.t);
    r.restore(a, before);
    assert.deepEqual(a.data, clean.data, `${op.t} desfeito`);
  }
});

test('pintar ao vivo dá o mesmo resultado que refazer o traço', () => {
  for (const op of OPS.filter((o) => o.pts)) {
    const live = picture();
    const s = r.start(live, op);
    for (let i = 0; i < op.pts.length; i += 3) {
      s.add(op.pts[i], op.pts[i + 1], op.pts[i + 2]);
      s.take();
    }
    s.end();
    const again = picture();
    r.applyOp(again, op);
    assert.deepEqual(live.data, again.data, op.t);
  }
});

test('nenhum retoque passa da seleção', () => {
  const sel = r.selectionFrom(r.shapeMask('rect', [[100, 80], [180, 120]], W, H), W, H);
  const clean = picture();
  for (const op of OPS.filter((o) => o.t !== 'crop')) {
    const img = picture();
    r.applyOp(img, { ...op, sel });
    for (let y = 0; y < H; y += 3) {
      for (let x = 0; x < W; x += 3) {
        if (x >= 100 && x < 180 && y >= 80 && y < 120) continue;
        assert.deepEqual(px(img, x, y), px(clean, x, y), `${op.t} em ${x},${y}`);
      }
    }
  }
});

test('carimbo copia a origem e borracha deixa transparente', () => {
  const clean = picture();
  const a = picture();
  r.applyOp(a, OPS[2]);
  assert.deepEqual(px(a, 40, 100), px(clean, 40, 50));
  const b = picture();
  r.applyOp(b, OPS[1]);
  assert.equal(px(b, 40, 100)[3], 0);
  assert.equal(px(b, 40, 150)[3], 255);
});

test('recuperação some com uma mancha e emenda com o degradê', () => {
  const img = picture();
  for (let y = 92; y < 104; y++) for (let x = 144; x < 156; x++) img.data.set([0, 0, 0, 255], (y * W + x) * 4);
  r.applyOp(img, { t: 'heal', size: 26, hard: 0.8, pts: [150, 98, 1] });
  const clean = picture();
  for (let y = 92; y < 104; y++) {
    for (let x = 144; x < 156; x++) for (let c = 0; c < 3; c++) assert.ok(Math.abs(px(img, x, y)[c] - px(clean, x, y)[c]) < 22);
  }
});

test('desfoque que mantém o contorno não cria semitransparência', () => {
  const img = picture();
  for (let i = 3; i < img.data.length; i += 4) if (((i >> 2) % W) < 100) img.data[i] = 0;
  r.applyOp(img, { t: 'gauss', radius: 8, keep: true });
  for (let i = 3; i < img.data.length; i += 4) assert.ok(img.data[i] === 0 || img.data[i] === 255);
  r.applyOp(img, { t: 'gauss', radius: 8, keep: false });
  assert.ok([...img.data].some((v, i) => i % 4 === 3 && v > 0 && v < 255));
});

test('seleções: varinha, soma, subtração, inversão e borda', () => {
  const img = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4).fill(255) };
  for (let y = 0; y < 30; y++) img.data.set([0, 0, 0, 255], (y * 40 + 20) * 4); // linha preta no meio
  const area = (s) => (s ? r.maskOf(s).reduce((a, b) => a + b, 0) : 0);
  const left = r.selectionFrom(r.wandMask(img, 2, 2, 10), 40, 30);
  assert.equal(area(left), 20 * 30);
  assert.equal(area(r.selectionFrom(r.wandMask(img, 2, 2, 10, false), 40, 30)), 39 * 30);
  assert.equal(area(r.invert(left, 40, 30)), 20 * 30);
  const box = () => r.shapeMask('rect', [[10, 0], [25, 30]], 40, 30);
  assert.equal(area(r.combine(left, box(), 'add', 40, 30)), 25 * 30);
  assert.equal(area(r.combine(left, box(), 'sub', 40, 30)), 10 * 30);
  assert.equal(area(r.growSelection(left, 1, 40, 30)), 21 * 30);
  assert.equal(r.combine(left, r.fullMask(left, 40, 30), 'sub', 40, 30), null);
  assert.equal(r.outlineOf(left).length, 4 * 4);
  const lasso = r.selectionFrom(r.shapeMask('lasso', [[5, 5], [15, 5], [15, 15], [5, 15]], 40, 30), 40, 30);
  assert.equal(area(lasso), 100);
});
