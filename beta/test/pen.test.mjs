import assert from 'node:assert/strict';
import test from 'node:test';
import * as pen from '../js/pen.js';

const near = (a, b, e = 0.001) => assert.ok(Math.abs(a - b) <= e, `${a} longe de ${b}`);
const curve = [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 100 }, { x: 100, y: 0, ix: 100, iy: 100, ox: 100, oy: 0 }];

test('a caixa segue a curva, não as alças', () => {
  const b = pen.boxOfNodes(curve, false);
  near(b.x, 0);
  near(b.w, 100);
  near(b.h, 75);
});

test('ponto novo não muda o desenho', () => {
  const next = pen.insert(curve, 0, 0.3);
  assert.equal(next.length, 3);
  const before = pen.segments(curve, false)[0];
  const [a, b] = pen.segments(next, false);
  for (const t of [0.1, 0.5, 0.9]) {
    pen.pointAt(a, t).forEach((v, i) => near(v, pen.pointAt(before, 0.3 * t)[i]));
    pen.pointAt(b, t).forEach((v, i) => near(v, pen.pointAt(before, 0.3 + 0.7 * t)[i]));
  }
  assert.ok(pen.isCorner(pen.insert([pen.corner(0, 0), pen.corner(10, 0)], 0, 0.5)[1]), 'em linha reta nasce um canto');
});

test('forma fechada tem o trecho de volta e aceita ponto nele', () => {
  const tri = [pen.corner(0, 0), pen.corner(100, 0), pen.corner(100, 100)];
  assert.equal(pen.segments(tri, true).length, 3);
  assert.equal(pen.nearest(tri, true, 48, 52).i, 2);
  const next = pen.insert(tri, 2, 0.5);
  assert.deepEqual([next[3].x, next[3].y], [50, 50]);
});

test('canto vira curva e volta a ser canto', () => {
  const list = [pen.corner(0, 0), pen.corner(50, 50), pen.corner(100, 0)];
  const soft = pen.toggleSmooth(list, 1, false);
  assert.ok(!pen.isCorner(soft[1]));
  near(soft[1].iy, soft[1].oy);
  assert.deepEqual(pen.toggleSmooth(soft, 1, false), list);
});
