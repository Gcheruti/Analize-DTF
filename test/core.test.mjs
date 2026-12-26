import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import * as c from '../js/core.js';

const image = (w, h, at) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(at(x, y), (y * w + x) * 4);
  return { data, width: w, height: h };
};
const alpha = (img, x, y) => img.data[(y * img.width + x) * 4 + 3];

test('converte medidas em 300 DPI', () => {
  assert.equal(c.cmToPx(2.54), 300);
  assert.equal(c.effectiveDpi(600, 5.08), 300);
});

test('encaixe não sobrepõe, respeita o espaço e a largura', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 60; round++) {
    const items = Array.from({ length: 25 }, (_, id) => ({ id, w: 2 + rnd() * 24, h: 2 + rnd() * 24 }));
    const { placed, tooBig } = c.pack(items, 57, 0.5);
    assert.deepEqual(tooBig, []);
    const boxes = items.map((it) => {
      const p = placed.get(it.id);
      return { x: p.x, y: p.y, w: p.rot ? it.h : it.w, h: p.rot ? it.w : it.h };
    });
    boxes.forEach((a, i) => {
      assert.ok(a.x >= 0.5 - 1e-6 && a.y >= 0.5 - 1e-6 && a.x + a.w <= 56.5 + 1e-6);
      for (const b of boxes.slice(i + 1)) {
        assert.ok(!c.overlaps({ ...a, w: a.w + 0.499, h: a.h + 0.499 }, { ...b, w: b.w + 0.499, h: b.h + 0.499 }));
      }
    });
  }
});

test('encaixe gira a peça quando só assim ela cabe e avisa quando não cabe', () => {
  const r = c.pack([{ id: 'a', w: 60, h: 20 }, { id: 'b', w: 60, h: 60 }], 57, 0.5);
  assert.equal(r.placed.get('a').rot, 90);
  assert.deepEqual(r.tooBig, ['b']);
  assert.deepEqual(c.pack([{ id: 'a', w: 60, h: 20 }], 57, 0.5, false).tooBig, ['a']);
});

const ring = () =>
  image(20, 20, (x, y) => {
    const d = Math.max(Math.abs(x - 9.5), Math.abs(y - 9.5));
    return d < 7 && d > 3 ? [200, 0, 0, 255] : [255, 255, 255, 255];
  });

test('remove o fundo liso e só limpa o miolo quando pedido', () => {
  const a = ring();
  c.removeFlatBackground(a);
  assert.equal(alpha(a, 0, 0), 0);
  assert.equal(alpha(a, 4, 9), 255);
  assert.equal(alpha(a, 9, 9), 255);
  const b = ring();
  c.removeFlatBackground(b, { holes: true });
  assert.equal(alpha(b, 9, 9), 0);
});

test('tira a cor do fundo do contorno', () => {
  // quadrado preto sobre branco, com um contorno de um pixel meio a meio
  const img = image(20, 20, (x, y) => {
    const d = Math.max(Math.abs(x - 9.5), Math.abs(y - 9.5));
    const v = d > 6 ? 255 : d > 5 ? 128 : 0;
    return [v, v, v, 255];
  });
  c.removeFlatBackground(img);
  const i = (9 * 20 + 4) * 4;
  assert.ok(img.data[i] < 4, `sobrou cor: ${img.data[i]}`);
  assert.ok(Math.abs(img.data[i + 3] - 127) < 4);
});

test('mede área visível e transparência parcial', () => {
  const img = image(10, 10, (x, y) => [0, 0, 0, x >= 2 && x < 6 && y >= 3 && y < 5 ? (x < 4 ? 100 : 255) : 0]);
  assert.deepEqual(c.inspectAlpha(img), { box: { x: 2, y: 3, w: 4, h: 2 }, semi: 0.5 });
  c.hardenEdges(img);
  assert.deepEqual(c.inspectAlpha(img).box, { x: 4, y: 3, w: 2, h: 2 });
  assert.equal(c.inspectAlpha(image(3, 3, () => [0, 0, 0, 0])).box, null);
});

test('PNG sai com tamanho, 300 DPI e os mesmos pixels', async () => {
  const w = 37;
  const h = 50;
  const src = image(w, h, (x, y) => [x * 5, y * 4, (x * y) % 256, (x + y) % 2 ? 255 : 90]).data;
  const blob = await c.encodePng({ width: w, height: h, bandHeight: 16, drawBand: (y, n) => src.slice(y * w * 4, (y + n) * w * 4) });
  const buf = Buffer.from(await blob.arrayBuffer());
  const chunks = {};
  for (let at = 8; at < buf.length; ) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    (chunks[type] ??= []).push(buf.subarray(at + 8, at + 8 + len));
    at += len + 12;
  }
  assert.equal(chunks.IHDR[0].readUInt32BE(0), w);
  assert.equal(chunks.IHDR[0].readUInt32BE(4), h);
  assert.equal(chunks.pHYs[0].readUInt32BE(0), 11811);
  const raw = inflateSync(Buffer.concat(chunks.IDAT));
  const got = new Uint8ClampedArray(src.length);
  for (let y = 0; y < h; y++) {
    for (let i = 0; i < w * 4; i++) {
      got[y * w * 4 + i] = (raw[y * (w * 4 + 1) + 1 + i] + (y ? got[(y - 1) * w * 4 + i] : 0)) & 255;
    }
  }
  assert.deepEqual(got, src);
});
