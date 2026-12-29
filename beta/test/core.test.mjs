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

test('acha a área visível e limpa conforme o corte', () => {
  const make = () => image(10, 10, (x, y) => [0, 0, 0, x >= 2 && x < 6 && y >= 3 && y < 5 ? (x < 4 ? 100 : 255) : 0]);
  assert.deepEqual(c.visibleBox(make()), { x: 2, y: 3, w: 4, h: 2 });
  const cleaned = make();
  c.cleanAlpha(cleaned);
  assert.deepEqual(c.visibleBox(cleaned), { x: 4, y: 3, w: 2, h: 2 });
  const kept = make();
  c.cleanAlpha(kept, { cut: 60 });
  assert.deepEqual(c.visibleBox(kept), { x: 2, y: 3, w: 4, h: 2 });
  assert.equal(c.visibleBox(image(3, 3, () => [0, 0, 0, 0])), null);
});

test('marca traço fino e não marca forma grossa', () => {
  // quadrado de 40 px, traço de 4 px e traço de 14 px
  const img = image(120, 60, (x, y) => {
    const on = y >= 10 && y < 50 && ((x >= 5 && x < 45) || (x >= 60 && x < 64) || (x >= 80 && x < 94));
    return [0, 0, 0, on ? 255 : 0];
  });
  const { map, semi } = c.analyze(img, 10);
  const marked = (x0, x1) => {
    let k = 0;
    for (let y = 0; y < 60; y++) for (let x = x0; x < x1; x++) if (map[y * 120 + x] === c.FINE) k++;
    return k;
  };
  assert.equal(marked(0, 50), 0);
  assert.equal(marked(55, 70), 4 * 40);
  assert.equal(marked(75, 100), 0);
  assert.equal(semi, 0);
});

test('marca sombra semitransparente e ignora contorno suave', () => {
  const edge = image(40, 40, (x) => [0, 0, 0, x < 10 ? 0 : x === 10 ? 120 : 255]);
  assert.equal(c.analyze(edge, 4).semi, 0);
  const shadow = image(40, 40, (x) => [0, 0, 0, x < 10 ? 0 : x < 25 ? 90 : 255]);
  const { semi, map } = c.analyze(shadow, 4);
  assert.equal(map[20 * 40 + 17], c.SEMI);
  assert.ok(semi > 0.3 && semi < 0.5);
});

test('modos de limpeza: preserva o contorno, firma tudo, ou apara a borda', () => {
  // vazio até 9, contorno suave na 10, sólido até 24, sombra de 25 em diante
  const make = () => image(40, 40, (x) => [0, 0, 0, x < 10 ? 0 : x === 10 ? 120 : x < 25 ? 255 : 90]);
  const row = (mode) => {
    const img = make();
    c.cleanAlpha(img, { mode });
    return [10, 11, 20, 33].map((x) => alpha(img, x, 20));
  };
  assert.deepEqual(row('soft'), [120, 255, 255, 0]);
  assert.deepEqual(row('medium'), [0, 255, 255, 0]);
  assert.deepEqual(row('strong'), [0, 0, 255, 0]);
});

test('retícula cobre a área do tom e só deixa pixel sólido ou vazio', () => {
  for (const tone of [0.2, 0.5, 0.8]) {
    const img = image(300, 300, () => [10, 20, 30, Math.round(tone * 255)]);
    c.halftone(img, { lpi: 30 });
    let on = 0;
    for (let i = 3; i < img.data.length; i += 4) {
      assert.ok(img.data[i] === 0 || img.data[i] === 255);
      on += img.data[i] ? 1 : 0;
    }
    assert.ok(Math.abs(on / 90000 - tone) < 0.02, `${tone}: ${on / 90000}`);
  }
});

test('retícula preserva o sólido e, na arte toda, some com a cor da camiseta', () => {
  const solid = image(50, 50, () => [200, 0, 0, 255]);
  c.halftone(solid);
  assert.ok(solid.data.every((v, i) => i % 4 !== 3 || v === 255));
  const black = image(50, 50, () => [0, 0, 0, 255]);
  c.halftone(black, { mode: 'full' });
  assert.ok(black.data.every((v, i) => i % 4 !== 3 || v === 0));
});

test('camiseta escura: o que é mais escuro que ela não recebe tinta', () => {
  const black = image(60, 60, () => [0, 0, 0, 255]);
  c.halftone(black, { mode: 'full', shirt: [19, 23, 35] });
  assert.ok(black.data.every((v, i) => i % 4 !== 3 || v === 0));
  const onRed = image(60, 60, () => [0, 0, 0, 255]);
  c.halftone(onRed, { mode: 'full', shirt: [200, 0, 0] });
  assert.ok(onRed.data.some((v, i) => i % 4 === 3 && v === 255));
});

test('retícula em cores puras: só cores cheias, cada canal com a área do seu tom', () => {
  for (const [shirt, art] of [[[0, 0, 0], [204, 128, 26]], [[255, 255, 255], [51, 128, 230]]]) {
    const img = image(300, 300, () => [...art, 255]);
    c.halftone(img, { mode: 'color', shirt });
    const on = [0, 0, 0];
    for (let i = 0; i < img.data.length; i += 4) {
      const inked = img.data[i + 3] === 255;
      assert.ok(inked || img.data[i + 3] === 0);
      for (let k = 0; k < 3; k++) {
        assert.ok(img.data[i + k] === 0 || img.data[i + k] === 255);
        if (inked && img.data[i + k] !== shirt[k]) on[k]++;
      }
    }
    on.forEach((n, k) => assert.ok(Math.abs(n / 90000 - Math.abs(art[k] - shirt[k]) / 255) < 0.02, `${shirt} ${k}: ${n / 90000}`));
  }
});

test('lê o DPI gravado no PNG e no JPG', async () => {
  const blob = await c.encodePng({ width: 2, height: 2, dpi: 72, drawBand: () => new Uint8ClampedArray(16) });
  assert.equal(c.readDpi(new Uint8Array(await blob.arrayBuffer())), 72);
  const jpg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0, 96, 0, 96, 0, 0, 0, 0);
  assert.equal(c.readDpi(jpg), 96);
  assert.equal(c.readDpi(new Uint8Array(40)), null);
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

test('apaga ponto solto e mantém a arte', () => {
  const img = image(60, 60, (x, y) => [0, 0, 0, (x > 20 && y > 20) || (x === 3 && y === 3) ? 255 : 0]);
  assert.equal(c.countSpecks(img, 5).count, 1);
  c.removeSpecks(img, 5);
  assert.equal(alpha(img, 3, 3), 0);
  assert.equal(alpha(img, 40, 40), 255);
});

test('reforça o traço fino até a medida, com a cor dele, e não toca no grosso', () => {
  const on = (x, y) => y >= 20 && y < 100 && ((x >= 30 && x < 33) || (x >= 70 && x < 100));
  const img = image(120, 120, (x, y) => (on(x, y) ? [200, 0, 0, 255] : [0, 0, 0, 0]));
  c.thickenFine(img, 10);
  const row = (x0, x1) => Array.from({ length: x1 - x0 }, (_, k) => alpha(img, x0 + k, 60)).filter((a) => a === 255).length;
  assert.ok(row(20, 45) >= 9 && row(20, 45) <= 12, `ficou com ${row(20, 45)}`);
  assert.equal(row(60, 115), 30);
  assert.equal(img.data[(60 * 120 + 28) * 4], 200);
});

test('contorno tem a largura pedida, também na diagonal', () => {
  const img = image(101, 101, (x, y) => [0, 0, 255, Math.hypot(x - 50, y - 50) <= 15 ? 255 : 0]);
  c.addOutline(img, 12, [255, 255, 0]);
  // Redondo: em todas as direções, a borda fica a 15 + 12 pixels do centro.
  for (let y = 0; y < 101; y++) {
    for (let x = 0; x < 101; x++) {
      const r = Math.hypot(x - 50, y - 50);
      if (r < 26.5) assert.ok(alpha(img, x, y) >= 128, `vazio em ${r}`);
      if (r > 27.5) assert.ok(alpha(img, x, y) < 128, `pintado em ${r}`);
    }
  }
  assert.deepEqual([...img.data.slice((50 * 101 + 72) * 4, (50 * 101 + 72) * 4 + 3)], [255, 255, 0]);
  assert.deepEqual([...img.data.slice((50 * 101 + 50) * 4, (50 * 101 + 50) * 4 + 3)], [0, 0, 255]);
});

test('níveis esticam o contraste e saturação -100 deixa cinza', () => {
  const img = image(2, 1, (x) => (x ? [200, 200, 200, 255] : [50, 50, 50, 255]));
  c.adjustColor(img, { black: 50, white: 200 });
  assert.deepEqual([img.data[0], img.data[4]], [0, 255]);
  const gray = image(1, 1, () => [200, 40, 90, 255]);
  c.adjustColor(gray, { sat: -100 });
  assert.ok(gray.data[0] === gray.data[1] && gray.data[1] === gray.data[2]);
});

test('todas as formas de retícula cobrem a área do tom', () => {
  for (const shape of ['round', 'ellipse', 'line', 'square']) {
    const img = image(300, 300, () => [0, 0, 0, 102]);
    c.halftone(img, { lpi: 25, shape });
    let on = 0;
    for (let i = 3; i < img.data.length; i += 4) on += img.data[i] ? 1 : 0;
    assert.ok(Math.abs(on / 90000 - 0.4) < 0.03, `${shape}: ${on / 90000}`);
  }
});

test('encaixe acha a combinação de giros que cabe em um A3', () => {
  const items = [
    ...['a', 'b'].map((id) => ({ id, w: 26, h: 6.7 })),
    ...['c', 'd', 'e', 'f'].map((id) => ({ id, w: 9, h: 15 })),
    ...['g', 'h'].map((id) => ({ id, w: 5, h: 5 })),
  ];
  const { placed } = c.pack(items, 29.7, 0.5);
  const end = Math.max(...items.map((it) => placed.get(it.id).y + (placed.get(it.id).rot ? it.w : it.h)));
  assert.ok(end + 0.5 <= 42, `terminou em ${end}`);
  assert.deepEqual([...c.pack(items, 29.7, 0.5).placed], [...placed]);
});

test('encaixe de muitas peças continua rápido', () => {
  const items = Array.from({ length: 300 }, (_, id) => ({ id, w: 5 + (id % 7), h: 4 + (id % 5) }));
  const t = performance.now();
  c.pack(items, 57, 0.5);
  assert.ok(performance.now() - t < 1000);
});
