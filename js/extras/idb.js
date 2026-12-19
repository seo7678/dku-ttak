// Minimal IndexedDB adapter: database "ttak", store "session".
const DB = 'ttak', STORE = 'session';

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function run(mode, fn) {
  return open().then((db) => new Promise((res, rej) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); res(req.result); };
    tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
  }));
}

export const idbAdapter = {
  get: (k) => run('readonly', (s) => s.get(k)),
  put: (k, v) => run('readwrite', (s) => s.put(v, k)),
  del: (k) => run('readwrite', (s) => s.delete(k)),
  list: (prefix) => run('readonly', (s) => s.getAll(IDBKeyRange.bound(prefix, prefix+'\uffff'))),
  clearThrough: (prefix, end) => run('readwrite', (s) => s.delete(IDBKeyRange.bound(prefix, prefix + end))),
  clearPrefix: (prefix) => run('readwrite', (s) => s.delete(IDBKeyRange.bound(prefix, prefix+'\uffff'))),
};
