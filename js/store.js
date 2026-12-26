// Guarda a folha neste navegador. Se o navegador não permitir, segue sem salvar.

const open = () =>
  new Promise((ok, fail) => {
    const r = indexedDB.open('folha-dtf', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('projeto');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

async function run(mode, use) {
  const db = await open();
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

export const loadProject = () => run('readonly', (s) => s.get('atual')).catch(() => null);
export const saveProject = (data) => run('readwrite', (s) => s.put(data, 'atual')).then(() => true, () => false);
