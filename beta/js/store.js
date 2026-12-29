// Guarda a folha neste navegador. Se o navegador não permitir, segue sem salvar.
// O beta tem gravação própria, para um teste nunca estragar a folha da versão atual.

const BETA = document.documentElement.dataset.canal === 'beta';
const NAME = BETA ? 'folha-dtf-beta' : 'folha-dtf';

const open = (name) =>
  new Promise((ok, fail) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('projeto');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

async function run(name, mode, use) {
  const db = await open(name);
  try {
    return await new Promise((ok, fail) => {
      const tx = db.transaction('projeto', mode);
      const req = use(tx.objectStore('projeto'));
      tx.oncomplete = () => ok(req.result);
      tx.onerror = tx.onabort = () => fail(tx.error);
    });
  } finally {
    db.close();
  }
}

const read = (name) => run(name, 'readonly', (s) => s.get('atual')).catch(() => null);

/** Na primeira vez, o beta começa com uma cópia da folha da versão atual. */
export const loadProject = async () => (await read(NAME)) ?? (BETA ? await read('folha-dtf') : null);
export const saveProject = (data) => run(NAME, 'readwrite', (s) => s.put(data, 'atual')).then(() => true, () => false);

/** Fontes trazidas pela pessoa: uma lista de [nome, arquivo]. */
export const loadFonts = async () => (await run(NAME, 'readonly', (s) => s.get('fontes')).catch(() => null)) ?? [];
export const saveFont = async (name, data) => {
  const list = [...(await loadFonts()).filter(([n]) => n !== name), [name, data]];
  return run(NAME, 'readwrite', (s) => s.put(list, 'fontes')).then(() => true, () => false);
};
