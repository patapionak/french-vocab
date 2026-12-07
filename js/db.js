// Minimal IndexedDB wrapper.
// Stores: cards (keyPath id), log (auto id), custom (keyPath id), kv (key/value).

const DB_NAME = 'french-vocab';
const DB_VERSION = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cards')) db.createObjectStore('cards', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('log')) db.createObjectStore('log', { autoIncrement: true });
      if (!db.objectStoreNames.contains('custom')) db.createObjectStore('custom', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll(store) {
  const db = await open();
  return wrap(db.transaction(store).objectStore(store).getAll());
}

export async function get(store, key) {
  const db = await open();
  return wrap(db.transaction(store).objectStore(store).get(key));
}

export async function put(store, value, key) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  if (key === undefined) tx.objectStore(store).put(value);
  else tx.objectStore(store).put(value, key);
  return done(tx);
}

export async function del(store, key) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return done(tx);
}

// Save a review atomically: updated card + log entry.
export async function saveReview(card, entry) {
  const db = await open();
  const tx = db.transaction(['cards', 'log'], 'readwrite');
  tx.objectStore('cards').put(card);
  const req = entry ? tx.objectStore('log').add(entry) : null;
  await done(tx);
  return req ? req.result : undefined; // log key, used for undo
}

export async function exportAll() {
  const [cards, log, custom] = await Promise.all([getAll('cards'), getAll('log'), getAll('custom')]);
  const settings = await get('kv', 'settings');
  return {
    app: 'french-vocab', format: 1, exported: new Date().toISOString(),
    settings: settings || {}, cards, log, custom,
  };
}

export async function importAll(data) {
  if (!data || data.app !== 'french-vocab' || !Array.isArray(data.cards)) {
    throw new Error('Not a french-vocab backup file');
  }
  const db = await open();
  const tx = db.transaction(['cards', 'log', 'custom', 'kv'], 'readwrite');
  for (const s of ['cards', 'log', 'custom']) tx.objectStore(s).clear();
  for (const c of data.cards) tx.objectStore('cards').put(c);
  for (const e of data.log || []) tx.objectStore('log').add(e);
  for (const w of data.custom || []) tx.objectStore('custom').put(w);
  if (data.settings) tx.objectStore('kv').put(data.settings, 'settings');
  return done(tx);
}

export async function resetProgress() {
  const db = await open();
  const tx = db.transaction(['cards', 'log'], 'readwrite');
  tx.objectStore('cards').clear();
  tx.objectStore('log').clear();
  return done(tx);
}
