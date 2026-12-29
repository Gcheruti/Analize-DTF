// Leva o beta para o site principal: `npm run promover`.
// Troca css, js, img, fonts, licenses e test da raiz pelos do beta e ajusta o que é diferente no index.html.
// A versão anterior continua no histórico do Git. A pasta beta não muda.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CANAL = '<!-- canal --><nav class="canal" aria-label="Versão do site"><a href="./" aria-current="page">Atual</a><a href="beta/">Beta</a></nav><!-- /canal -->';

/** O index.html do beta, com as marcas da versão atual. */
export function pageForMain(html) {
  const swap = (text, from, to) => {
    if (!from.test(text)) throw new Error(`Não achei ${from} no beta/index.html.`);
    return text.replace(from, to);
  };
  let page = swap(html, /data-canal="beta"/, 'data-canal="atual"');
  page = swap(page, /<meta name="robots"[^\n]*\n/, '');
  return swap(page, /<!-- canal -->.*?<!-- \/canal -->/s, CANAL);
}

export function promote(root) {
  const page = pageForMain(readFileSync(join(root, 'beta/index.html'), 'utf8')); // antes de apagar qualquer coisa
  for (const dir of ['css', 'js', 'img', 'fonts', 'licenses', 'test']) {
    rmSync(join(root, dir), { recursive: true, force: true });
    cpSync(join(root, 'beta', dir), join(root, dir), { recursive: true });
  }
  writeFileSync(join(root, 'index.html'), page);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  promote(fileURLToPath(new URL('..', import.meta.url)));
  console.log('Beta copiado para o site principal. Confira com `npm test` e `npm start` antes de enviar.');
}
