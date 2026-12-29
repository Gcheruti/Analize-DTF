import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addGlow, halftone, pickColor } from '../js/core.js';
import { finish } from '../js/finish.js';

const W = 900;
const solid = (color = [200, 40, 40, 255]) => {
  const data = new Uint8ClampedArray(W * W * 4);
  for (let i = 0; i < data.length; i += 4) data.set(color, i);
  return { data, width: W, height: W };
};
const inked = ({ data }) => {
  let on = 0;
  for (let i = 3; i < data.length; i += 4) {
    assert.ok(data[i] === 0 || data[i] === 255, 'criou semitransparência');
    on += data[i] ? 1 : 0;
  }
  return on / (data.length / 4);
};

test('desgaste tira perto da porcentagem pedida', () => {
  for (const wearKind of ['grain', 'scratch', 'crack']) {
    for (const wear of [10, 30]) {
      const img = solid();
      finish(img, { dpi: 100, wear, wearKind }); // 23 cm, vários ladrilhos
      assert.ok(Math.abs(1 - inked(img) - wear / 100) < 0.04, `${wearKind} ${wear}: ${1 - inked(img)}`);
    }
  }
});

test('respiros abrem a área pedida, em linhas ou furos', () => {
  for (const vent of ['line', 'hole']) {
    const img = solid();
    finish(img, { dpi: 300, vent, ventOpen: 25, ventGap: 1.5, ventAngle: 75 });
    assert.ok(Math.abs(inked(img) - 0.75) < 0.02, `${vent}: ${inked(img)}`);
  }
});

test('ângulo do respiro: 90 graus é vertical e 0 é horizontal', () => {
  const at = (img, x, y) => img.data[(y * W + x) * 4 + 3];
  const column = (img, x) => Array.from({ length: 200 }, (_, y) => at(img, x, y));
  const up = solid();
  finish(up, { dpi: 300, vent: 'line', ventAngle: 90 });
  assert.equal(new Set(column(up, 50)).size, 1);
  const flat = solid();
  finish(flat, { dpi: 300, vent: 'line', ventAngle: 0 });
  assert.equal(new Set(column(flat, 50)).size, 2);
});

test('moldura oval recorta, e a borda rasgada fica dentro do limite', () => {
  const oval = solid();
  finish(oval, { dpi: 300, frame: 'ellipse' });
  assert.ok(Math.abs(inked(oval) - Math.PI / 4) < 0.01);
  const torn = solid();
  finish(torn, { dpi: 254, rough: 5 }); // 5 mm = 50 px
  assert.ok(inked(torn) < 0.97);
  for (let y = 51; y < W - 51; y += 7) for (let x = 51; x < W - 51; x += 7) assert.equal(torn.data[(y * W + x) * 4 + 3], 255);
});

test('vazar tira a cor, e separar deixa só ela', () => {
  const two = () => {
    const img = solid();
    for (let i = 0; i < img.data.length / 2; i += 4) img.data.set([10, 10, 12, 255], i);
    return img;
  };
  const drop = two();
  pickColor(drop, { mode: 'drop', color: [0, 0, 0], tolerance: 20 });
  assert.equal(drop.data[3], 0);
  assert.equal(drop.data.at(-1), 255);
  const keep = two();
  pickColor(keep, { mode: 'keep', color: [0, 0, 0], tolerance: 20 });
  assert.equal(keep.data[3], 255);
  assert.equal(keep.data.at(-1), 0);
});

test('brilho some com a distância e a retícula o deixa sólido', () => {
  const img = { data: new Uint8ClampedArray(200 * 200 * 4), width: 200, height: 200 };
  for (let y = 80; y < 120; y++) for (let x = 80; x < 120; x++) img.data.set([255, 0, 0, 255], (y * 200 + x) * 4);
  addGlow(img, 50, [0, 255, 255]);
  const a = (x) => img.data[(100 * 200 + x) * 4 + 3];
  assert.equal(a(100), 255);
  assert.ok(a(125) > a(140) && a(140) > a(160));
  assert.equal(a(175), 0);
  halftone(img, { mode: 'fade' });
  inked(img);
});

test('retícula irregular cobre a área do tom', () => {
  const img = solid([0, 0, 0, 102]);
  halftone(img, { shape: 'grain' });
  assert.ok(Math.abs(inked(img) - 0.4) < 0.05, `${inked(img)}`);
});
