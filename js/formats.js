// Monta os arquivos de saída. Cada função recebe a folha descrita por `sheet`:
// { width, height, dpi, pieces } com medidas em pixels, onde cada peça é
// { name, art, img, x, y, w, h, rot }, sendo w e h o espaço ocupado já com o giro.

import { crc32 } from './core.js';

const BAND = 256;
const text = new TextEncoder();
const pause = () => new Promise((ok) => setTimeout(ok)); // deixa a tela respirar

/** Desenha faixas de uma região da folha sem criar um canvas do tamanho dela. */
export function painter(pieces, { x: x0 = 0, y: y0 = 0, width }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = BAND;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  return async (y, h) => {
    await pause();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, width, BAND);
    for (const p of pieces) {
      if (p.y - y0 + p.h < y || p.y - y0 > y + h) continue;
      const turned = p.rot % 180 !== 0;
      const w = turned ? p.h : p.w;
      const ih = turned ? p.w : p.h;
      // No tamanho exato, ou em retícula, copia os pixels sem borrar os pontos.
      g.imageSmoothingEnabled = !p.crisp;
      g.imageSmoothingQuality = 'high';
      g.setTransform(1, 0, 0, 1, p.x - x0 + p.w / 2, p.y - y0 - y + p.h / 2);
      g.rotate((p.rot * Math.PI) / 180);
      g.drawImage(p.img, -w / 2, -ih / 2, w, ih);
    }
    return g.getImageData(0, 0, width, h).data;
  };
}

async function deflate(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Escreve números em big-endian, como o PSD pede. */
function be(...fields) {
  const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
  const v = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 8) v.setBigUint64(at, BigInt(value));
    else if (size === 4) v.setUint32(at, value >>> 0);
    else if (size === 2) v.setUint16(at, value & 0xffff);
    else v.setUint8(at, value);
    at += size;
  }
  return out;
}
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/* ---------- TIFF ---------- */

export async function toTiff({ width, height, dpi, pieces }, onProgress) {
  const draw = painter(pieces, { width });
  const strips = [];
  for (let y = 0; y < height; y += BAND) {
    const h = Math.min(BAND, height - y);
    const px = await draw(y, h);
    const raw = new Uint8Array(px.length);
    for (let row = 0, i = 0; row < h; row++) {
      for (let x = 0; x < width * 4; x++, i++) raw[i] = x < 4 ? px[i] : px[i] - px[i - 4];
    }
    strips.push(await deflate(raw));
    onProgress((y + h) / height);
  }
  let end = 8;
  const offsets = strips.map((s) => {
    const at = end;
    end += s.length;
    return at;
  });
  const pad = end % 2;
  const ifd = end + pad;
  const tags = [
    [256, 4, [width]],
    [257, 4, [height]],
    [258, 3, [8, 8, 8, 8]],
    [259, 3, [8]], // deflate
    [262, 3, [2]], // RGB
    [273, 4, offsets],
    [277, 3, [4]],
    [278, 4, [BAND]],
    [279, 4, strips.map((s) => s.length)],
    [282, 5, [Math.round(dpi * 100), 100]],
    [283, 5, [Math.round(dpi * 100), 100]],
    [284, 3, [1]],
    [296, 3, [2]], // polegadas
    [317, 3, [2]], // diferença horizontal
    [338, 3, [2]], // canal de transparência
  ];
  const table = new Uint8Array(2 + tags.length * 12 + 4);
  const tv = new DataView(table.buffer);
  tv.setUint16(0, tags.length, true);
  const extra = [];
  let extraAt = ifd + table.length;
  tags.forEach(([tag, type, values], k) => {
    const at = 2 + k * 12;
    const size = type === 3 ? 2 : 4;
    const body = new Uint8Array(Math.max(4, values.length * size));
    const bv = new DataView(body.buffer);
    values.forEach((v, j) => (size === 2 ? bv.setUint16(j * 2, v, true) : bv.setUint32(j * 4, v, true)));
    tv.setUint16(at, tag, true);
    tv.setUint16(at + 2, type, true);
    tv.setUint32(at + 4, type === 5 ? 1 : values.length, true);
    if (values.length * size <= 4) table.set(body, at + 8);
    else {
      tv.setUint32(at + 8, extraAt, true);
      extra.push(body);
      extraAt += body.length;
    }
  });
  const head = new Uint8Array(8);
  head.set([0x49, 0x49, 42, 0]);
  new DataView(head.buffer).setUint32(4, ifd, true);
  return new Blob([head, ...strips, new Uint8Array(pad), table, ...extra], { type: 'image/tiff' });
}

/* ---------- PSD ---------- */

/** Compressão PackBits de uma linha. `src` tem os valores a cada `step` posições. */
export function packBits(src, from, count, step) {
  const at = (i) => src[from + i * step];
  const out = [];
  let i = 0;
  while (i < count) {
    let run = 1;
    while (run < 128 && i + run < count && at(i + run) === at(i)) run++;
    if (run > 2) {
      out.push(257 - run, at(i));
      i += run;
      continue;
    }
    const start = i;
    while (i < count && i - start < 128) {
      if (i + 2 < count && at(i) === at(i + 1) && at(i) === at(i + 2)) break;
      i++;
    }
    out.push(i - start - 1);
    for (let k = start; k < i; k++) out.push(at(k));
  }
  return Uint8Array.from(out);
}

/** Lê a região por faixas e devolve as linhas comprimidas de cada canal RGBA. */
async function packRegion(draw, width, height, { onWhite = false, onProgress }) {
  const rows = [[], [], [], []];
  for (let y = 0; y < height; y += BAND) {
    const h = Math.min(BAND, height - y);
    const px = await draw(y, h);
    if (onWhite) {
      for (let i = 0; i < px.length; i += 4) {
        const a = px[i + 3];
        if (a === 255) continue;
        for (let c = 0; c < 3; c++) px[i + c] = (px[i + c] * a + 255 * (255 - a)) / 255;
      }
    }
    for (let row = 0; row < h; row++) {
      for (let c = 0; c < 4; c++) rows[c].push(packBits(px, row * width * 4 + c, width, 4));
    }
    onProgress?.(h);
  }
  return rows;
}

/** PSD com uma camada por arte. Acima de 30.000 pixels vira PSB, o PSD grande. */
export async function toPsd({ width, height, dpi, pieces }, onProgress) {
  const big = Math.max(width, height) > 30000;
  const LEN = big ? 8 : 4;
  const COUNT = big ? 4 : 2;
  const total = height + pieces.reduce((n, p) => n + p.h, 0);
  let done = 0;
  const step = (h) => onProgress((done += h) / total);
  const counts = (rows) => be(...rows.map((r) => [COUNT, r.length]));

  const records = [];
  const pixels = [];
  for (const p of pieces) {
    const rows = await packRegion(painter([p], { x: p.x, y: p.y, width: p.w }), p.w, p.h, { onProgress: step });
    const channels = [3, 0, 1, 2].map((c) => join([be([2, 1]), counts(rows[c]), ...rows[c]]));
    pixels.push(...channels);

    const name = p.name.slice(0, 60);
    const plain = ascii(name.normalize('NFD').replace(/[^\x20-\x7e]/g, ''));
    const pascal = new Uint8Array(Math.ceil((plain.length + 1) / 4) * 4);
    pascal[0] = plain.length;
    pascal.set(plain, 1);
    const chars = [...Array(name.length).keys()].map((i) => [2, name.charCodeAt(i)]);
    const unicode = be([4, name.length], ...chars, ...(name.length % 2 ? [[2, 0]] : []));
    const extra = join([be([4, 0], [4, 0]), pascal, ascii('8BIMluni'), be([4, unicode.length]), unicode]);
    records.push(
      be([4, p.y], [4, p.x], [4, p.y + p.h], [4, p.x + p.w], [2, 4]),
      ...channels.map((data, k) => be([2, k - 1], [LEN, data.length])),
      ascii('8BIMnorm'),
      be([1, 255], [1, 0], [1, 8], [1, 0], [4, extra.length]),
      extra,
    );
  }

  const layerBytes = [be([2, -pieces.length]), ...records, ...pixels];
  let layerLength = layerBytes.reduce((n, p) => n + p.length, 0);
  const fill = (4 - (layerLength % 4)) % 4;
  if (fill) layerBytes.push(new Uint8Array(fill));
  layerLength += fill;

  const flat = await packRegion(painter(pieces, { width }), width, height, { onWhite: true, onProgress: step });
  const fixed = Math.round(dpi * 65536);
  const resolution = join([ascii('8BIM'), be([2, 1005], [2, 0], [4, 16], [4, fixed], [2, 1], [2, 2], [4, fixed], [2, 1], [2, 2])]);
  const parts = [
    ascii('8BPS'),
    be([2, big ? 2 : 1], [4, 0], [2, 0], [2, 4], [4, height], [4, width], [2, 8], [2, 3]),
    be([4, 0], [4, resolution.length]),
    resolution,
    be([LEN, layerLength + LEN + 4], [LEN, layerLength]),
    ...layerBytes,
    be([4, 0]),
    be([2, 1]),
    ...flat.map(counts),
    ...flat.flat(),
  ];
  return { blob: new Blob(parts, { type: 'image/vnd.adobe.photoshop' }), ext: big ? 'psb' : 'psd' };
}

/* ---------- PDF ---------- */

/** PDF em tamanho real, com cada arte como uma imagem separada e transparente. */
export async function toPdf({ width, height, dpi, pieces }, onProgress) {
  const images = [...new Set(pieces.map((p) => p.img))];
  const objects = []; // cada item é uma lista de pedaços de bytes
  const add = (...parts) => objects.push(parts.map((p) => (typeof p === 'string' ? text.encode(p) : p)));

  // Páginas acima de 200 polegadas precisam de uma unidade maior.
  const unit = Math.max(1, Math.ceil(Math.max(width, height) / dpi / 200));
  const k = 72 / dpi / unit;
  const n = (v) => Number(v.toFixed(4)).toString();
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  const names = images.map((_, i) => `/A${i} ${5 + i * 2} 0 R`).join(' ');
  add(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(width * k)} ${n(height * k)}]${unit > 1 ? ` /UserUnit ${unit}` : ''} ` +
      `/Group << /S /Transparency /CS /DeviceRGB >> /Resources << /XObject << ${names} >> >> /Contents 4 0 R >>`,
  );
  const ops = pieces.map((p) => {
    const turned = p.rot % 180 !== 0;
    const w = (turned ? p.h : p.w) * k;
    const h = (turned ? p.w : p.h) * k;
    const t = (p.rot * Math.PI) / 180;
    const [a, b, c, d] = [w * Math.cos(t), -w * Math.sin(t), h * Math.sin(t), h * Math.cos(t)];
    const e = (p.x + p.w / 2) * k - (a + c) / 2;
    const f = (height - p.y - p.h / 2) * k - (b + d) / 2;
    return `q ${[a, b, c, d, e, f].map(n).join(' ')} cm /A${images.indexOf(p.img)} Do Q`;
  });
  const content = ops.join('\n');
  add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);

  for (const [i, img] of images.entries()) {
    const { width: w, height: h } = img;
    const g = img.getContext('2d');
    const color = new Uint8Array((w * 3 + 1) * h);
    const alpha = new Uint8Array((w + 1) * h);
    for (let y = 0; y < h; y += BAND) {
      await pause();
      const rows = Math.min(BAND, h - y);
      const px = g.getImageData(0, y, w, rows).data;
      for (let row = 0; row < rows; row++) {
        let s = row * w * 4;
        let c = (y + row) * (w * 3 + 1) + 1;
        let a = (y + row) * (w + 1) + 1;
        for (let x = 0; x < w; x++, s += 4) {
          color[c++] = px[s];
          color[c++] = px[s + 1];
          color[c++] = px[s + 2];
          alpha[a++] = px[s + 3];
        }
      }
    }
    const size = `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 8 /Filter /FlateDecode`;
    const rowsOf = (colors) => `/DecodeParms << /Predictor 15 /Colors ${colors} /Columns ${w} >>`;
    const rgb = await deflate(color);
    const mask = await deflate(alpha);
    add(`<< ${size} /ColorSpace /DeviceRGB ${rowsOf(3)} /SMask ${6 + i * 2} 0 R /Length ${rgb.length} >>\nstream\n`, rgb, '\nendstream');
    add(`<< ${size} /ColorSpace /DeviceGray ${rowsOf(1)} /Length ${mask.length} >>\nstream\n`, mask, '\nendstream');
    onProgress((i + 1) / images.length);
  }

  const parts = [text.encode('%PDF-1.6\n'), Uint8Array.of(37, 226, 227, 207, 211, 10)];
  let at = parts[0].length + parts[1].length;
  const push = (p) => {
    parts.push(p);
    at += p.length;
  };
  const offsets = objects.map((obj, i) => {
    const start = at;
    push(text.encode(`${i + 1} 0 obj\n`));
    obj.forEach(push);
    push(text.encode('\nendobj\n'));
    return start;
  });
  const start = at;
  push(
    text.encode(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`,
    ),
  );
  return new Blob(parts, { type: 'application/pdf' });
}

/* ---------- ZIP e JPG ---------- */

/** ZIP sem compressão, porque PNG já é comprimido. `files` = [{ name, blob }]. */
export async function toZip(files) {
  const body = [];
  const index = [];
  let at = 0;
  let indexSize = 0;
  for (const { name, blob } of files) {
    const data = new Uint8Array(await blob.arrayBuffer());
    const label = text.encode(name);
    const common = new Uint8Array(26);
    const v = new DataView(common.buffer);
    v.setUint16(0, 20, true);
    v.setUint16(2, 0x0800, true); // nomes em UTF-8
    v.setUint16(8, 0x21, true); // 1º de janeiro de 1980
    v.setUint32(10, crc32(data), true);
    v.setUint32(14, data.length, true);
    v.setUint32(18, data.length, true);
    v.setUint16(22, label.length, true);
    body.push(Uint8Array.of(0x50, 0x4b, 3, 4), common, label, data);
    const tail = new Uint8Array(14);
    new DataView(tail.buffer).setUint32(10, at, true);
    index.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), common, tail, label);
    at += 30 + label.length + data.length;
    indexSize += 46 + label.length;
  }
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  end.set([0x50, 0x4b, 5, 6]);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, indexSize, true);
  ev.setUint32(16, at, true);
  return new Blob([...body, ...index, end], { type: 'application/zip' });
}

/** Imagem leve da folha sobre uma cor, para mostrar ao cliente. */
export function toJpg({ width, height, pieces }, color) {
  const s = Math.min(1, 2400 / width, 6000 / height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * s);
  canvas.height = Math.round(height * s);
  const g = canvas.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = 'high';
  for (const p of pieces) {
    const turned = p.rot % 180 !== 0;
    const w = (turned ? p.h : p.w) * s;
    const h = (turned ? p.w : p.h) * s;
    g.setTransform(1, 0, 0, 1, (p.x + p.w / 2) * s, (p.y + p.h / 2) * s);
    g.rotate((p.rot * Math.PI) / 180);
    g.drawImage(p.img, -w / 2, -h / 2, w, h);
  }
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Imagem grande demais.'))), 'image/jpeg', 0.9));
}
