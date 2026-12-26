import test from 'node:test';
import assert from 'node:assert/strict';
import { suggest } from '../js/auto.js';

const SIZE = 120;
const image = (at) => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) data.set(at(Math.hypot(x - 60, y - 60), x, y), (y * SIZE + x) * 4);
  }
  return { data, width: SIZE, height: SIZE };
};

test('fundo branco: remove', () => {
  const { settings, done } = suggest(image((d) => (d < 40 ? [200, 0, 0, 255] : [255, 255, 255, 255])));
  assert.equal(settings.bg, true);
  assert.equal(settings.ht, '');
  assert.equal(done.length, 1);
});

test('fundo com ruído de JPG: usa tolerância maior', () => {
  const clean = suggest(image((d) => (d < 40 ? [200, 0, 0, 255] : [240, 240, 240, 255])));
  const noisy = suggest(
    image((d, x, y) => {
      const v = 240 - ((x * 7 + y * 13) % 24);
      return d < 40 ? [200, 0, 0, 255] : [v, v, v, 255];
    }),
  );
  assert.equal(noisy.settings.bg, true);
  assert.ok(noisy.settings.tol > clean.settings.tol);
});

test('brilho sobre preto: retícula na arte toda, com a camiseta preta', () => {
  const { settings } = suggest(image((d) => [Math.max(0, 255 - d * 4.6), Math.max(0, 120 - d * 2.2), 0, 255]));
  assert.equal(settings.ht, 'full');
  assert.equal(settings.bg, false);
  assert.equal(settings.shirt, '#000000');
});

test('sombra grande em PNG: retícula só na sombra', () => {
  const { settings } = suggest(image((d) => [0, 0, 0, d < 30 ? 255 : Math.max(0, 200 - (d - 30) * 8)]));
  assert.equal(settings.ht, 'fade');
  assert.equal(settings.bg, false);
});

test('sujeira pequena: limpa sem retícula', () => {
  const { settings } = suggest(image((d, x, y) => [0, 0, 0, d < 40 ? 255 : x < 8 && y < 8 ? 40 : 0]));
  assert.equal(settings.solid, true);
  assert.equal(settings.ht, '');
});

test('arte pronta e foto cheia: não mexe', () => {
  assert.deepEqual(suggest(image((d) => [0, 80, 200, d < 40 ? 255 : 0])).done, []);
  assert.deepEqual(suggest(image((d, x, y) => [x * 2, y * 2, (x * y) % 255, 255])).done, []);
});
