import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promote } from './promover.mjs';

test('promover troca a versão atual pelo beta, sem levar as marcas do beta', () => {
  const root = mkdtempSync(join(tmpdir(), 'dtf-'));
  const repo = fileURLToPath(new URL('..', import.meta.url));
  for (const item of ['index.html', 'css', 'js', 'img', 'test', 'beta']) cpSync(join(repo, item), join(root, item), { recursive: true });
  writeFileSync(join(root, 'js/velho.js'), '');
  const beta = readFileSync(join(root, 'beta/index.html'), 'utf8');
  promote(root);
  const page = readFileSync(join(root, 'index.html'), 'utf8');
  assert.match(page, /data-canal="atual"/);
  assert.doesNotMatch(page, /noindex|data-canal="beta"/);
  assert.match(page, /<a href="beta\/">Beta/);
  assert.equal(existsSync(join(root, 'js/velho.js')), false);
  assert.equal(readFileSync(join(root, 'js/app.js'), 'utf8'), readFileSync(join(root, 'beta/js/app.js'), 'utf8'));
  assert.equal(readFileSync(join(root, 'beta/index.html'), 'utf8'), beta);
});
