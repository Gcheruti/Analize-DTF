import test from 'node:test';
import assert from 'node:assert/strict';
import { RECIPES, UNTOUCHED, applyRecipe, suggest } from '../js/auto.js';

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

test('arte pronta: não mexe', () => {
  assert.deepEqual(suggest(image((d) => [0, 80, 200, d < 40 ? 255 : 0])).done, []);
});

test('foto apagada ganha contraste; logotipo com pouca faixa de tom não muda de cor', () => {
  const photo = suggest(image((d, x, y) => [60 + x, 60 + y, 60 + ((x * y) % 120), 255])).settings;
  assert.ok(photo.black > 0 && photo.white < 255 && photo.sharp > 0);
  assert.equal(photo.bg, false);
  const logo = suggest(image((d) => [90, 90, 140, d < 40 ? 255 : 0])).settings;
  assert.deepEqual([logo.black, logo.white, logo.sharp], [0, 255, 0]);
});

test('traço fino é reforçado, ponto solto é apagado, retícula pronta é preservada', () => {
  const thin = suggest(image((d, x, y) => [0, 0, 0, d < 30 || (y === 110 && x > 10 && x < 110) ? 255 : 0])).settings;
  assert.equal(thin.thick, true);
  const speck = suggest(image((d, x, y) => [0, 0, 0, d < 40 || (x === 5 && y === 5) ? 255 : 0])).settings;
  assert.ok(speck.specks > 0);
  const dots = suggest(image((d, x, y) => [0, 0, 0, x % 6 < 3 && y % 6 < 3 ? 255 : 0]));
  assert.equal(dots.settings.specks, 0);
  assert.equal(dots.settings.thick, false);
  assert.match(dots.done.join(), /muitos pontos/);
});

test('toda receita só usa ajustes que existem', () => {
  for (const name of Object.keys(RECIPES)) {
    const { settings } = applyRecipe(name, { settings: { ...UNTOUCHED }, done: [] });
    assert.deepEqual(Object.keys(settings).sort(), Object.keys(UNTOUCHED).sort());
  }
});

test('foto em camiseta preta: tira fundo branco, mas deixa o preto para a retícula', () => {
  const run = (v) => applyRecipe('darkShirt', suggest(image((d) => (d < 40 ? [200, 0, 0, 255] : [v, v, v, 255]))));
  assert.equal(run(255).settings.bg, true);
  assert.equal(run(0).settings.bg, false);
  assert.doesNotMatch(run(0).done.join(), /Fundo liso/);
});

test('cada receita usa só ajustes que existem', () => {
  const base = suggest(image((d) => (d < 40 ? [200, 30, 0, 255] : [255, 255, 255, 255])));
  assert.deepEqual(base.main, [200, 30, 0]);
  for (const name of Object.keys(RECIPES)) {
    const { settings, done } = applyRecipe(name, base);
    assert.deepEqual(Object.keys(settings).sort(), Object.keys(UNTOUCHED).sort(), name);
    assert.ok(Object.values(settings).every((v) => v !== undefined), name);
    if (name !== 'auto') assert.ok(done.length, name);
  }
});

test('pegar uma cor informa quanto da arte mudou, e a paleta começa pela cor mais comum', async () => {
  const { palette, pickColor } = await import('../js/core.js');
  const data = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < 100; i++) data.set(i < 70 ? [20, 20, 30, 255] : [220, 40, 40, 255], i * 4);
  const art = () => ({ data: data.slice(), width: 10, height: 10 });
  assert.equal(palette(art()).length, 2);
  const red = { mode: 'drop', color: [220, 40, 40], tolerance: 20 };
  assert.ok(Math.abs(pickColor(art(), red) - 0.3) < 0.01);
  assert.equal(pickColor(art(), { ...red, color: [0, 255, 0] }), 0);
});
