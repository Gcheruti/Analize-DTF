import assert from 'node:assert/strict';
import test from 'node:test';
import * as r from '../js/retouch.js';
import { STYLES, warpPixels, warpedBox, warper } from '../js/warp.js';

const box = { x: 0, y: 0, w: 300, h: 100 };
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} longe de ${b}`);

test('arco: a borda de baixo mantém as pontas e o meio sobe', () => {
  const at = warper({ style: 'arc', bend: 50 }, box);
  near(at(0, 100)[0], 0);
  near(at(0, 100)[1], 100);
  near(at(300, 100)[0], 300);
  // Meia volta de 90 graus: a flecha é R - R cos 45, com R = 150 / sen 45.
  const R = 150 / Math.sin(Math.PI / 4);
  near(at(150, 100)[1], 100 - (R - R * Math.cos(Math.PI / 4)), 0.2);
  assert.ok(at(0, 0)[0] < 0, 'o topo abre para fora');
  const down = warper({ style: 'arc', bend: -50 }, box);
  assert.ok(down(150, 0)[1] > 0, 'curva negativa desce');
});

test('todo estilo deforma, e sem curva nada muda', () => {
  for (const style of Object.keys(STYLES)) {
    const at = warper({ style, bend: 50, h: 0, v: 0 }, box);
    const area = warpedBox(at, box);
    assert.ok([area.x, area.y, area.w, area.h].every(Number.isFinite) && area.w > 100 && area.h > 50, style);
    const moved = [[75, 0], [150, 0], [100, 50], [150, 100], [0, 0], [100, 33]].some(([x, y]) => Math.hypot(at(x, y)[0] - x, at(x, y)[1] - y) > 1);
    assert.ok(moved, `${style} não mudou nada`);
    assert.equal(warper({ style, bend: 0, h: 0, v: 0 }, box), null);
  }
  assert.equal(warper({ style: 'none', bend: 50 }, box), null);
});

test('deformar não abre frestas nem muda a cor', () => {
  const src = { width: 300, height: 100, data: new Uint8ClampedArray(300 * 100 * 4) };
  for (let i = 0; i < src.data.length; i += 4) src.data.set([200, 40, 10, 255], i);
  const at = warper({ style: 'arch', bend: 40 }, box);
  const to = warpedBox(at, box);
  const out = warpPixels(src, box, at, to, 1);
  for (let x = 6; x < 294; x++) {
    const [, top] = at(x, 0);
    for (let y = Math.ceil(top - to.y) + 3; y < top - to.y + 94; y++) {
      const i = (y * out.width + Math.round(x - to.x)) * 4;
      assert.deepEqual([...out.data.slice(i, i + 4)], [200, 40, 10, 255], `${x},${y}`);
    }
  }
});

test('objeto pinta só a área dele, desfaz e pode sair pela borda', () => {
  const [w, h] = [300, 200];
  r.setPainter({
    bounds: (op) => ({ x: op.x, y: op.y, w: op.w, h: op.h }),
    stamp: (op, area) => area.data.map((v, i) => (i % 4 === 3 ? 255 : op.tone)),
  });
  for (const at of [{ x: 100, y: 50 }, { x: -20, y: -10 }, { x: 280, y: 190 }, { x: 900, y: 0 }]) {
    const img = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    const op = { t: 'shape', ...at, w: 60, h: 40, tone: 90 };
    const before = r.applyOp(img, op);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inside = x >= at.x && x < at.x + 60 && y >= at.y && y < at.y + 40;
        assert.equal(img.data[(y * w + x) * 4], inside ? 90 : 0);
      }
    }
    r.restore(img, before);
    assert.ok(img.data.every((v) => v === 0));
  }
});

test('deslocar um retoque dá o mesmo desenho, só que em outro lugar', () => {
  const blank = () => ({ width: 300, height: 200, data: new Uint8ClampedArray(300 * 200 * 4) });
  const mask = r.shapeMask('ellipse', [[60, 40], [160, 120]], 300, 200);
  const sel = r.selectionFrom(mask, 300, 200);
  const list = [
    { t: 'fill', color: '#336699', opacity: 1, sel },
    { t: 'brush', color: '#ff0000', size: 20, hard: 0.6, opacity: 1, pts: [40, 50, 1, 150, 100, 1] },
    { t: 'crop', x: 50, y: 45, w: 90, h: 60 },
  ];
  const [a, b] = [blank(), blank()];
  for (const op of list) {
    r.applyOp(a, op);
    r.applyOp(b, r.shifted(op, 37, 21));
  }
  for (let y = 0; y < 179; y++) for (let x = 0; x < 263; x++) assert.equal(b.data[((y + 21) * 300 + x + 37) * 4 + 3], a.data[(y * 300 + x) * 4 + 3], `${x},${y}`);
});
