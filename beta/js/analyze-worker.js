// Trabalho pesado fora da tela principal, para o editor não travar.
import { analyze } from './core.js';
import { suggest } from './auto.js';

self.onmessage = ({ data: { id, task, img, minPx, options } }) => {
  if (task === 'suggest') self.postMessage({ id, result: suggest(img, options) });
  else {
    const result = analyze(img, minPx);
    self.postMessage({ id, result }, [result.map.buffer]);
  }
};
