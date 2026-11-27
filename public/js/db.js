/**
 * FIREADER — IndexedDB Storage Layer
 * Stores: reading history, settings, annotations
 */
const DB = (() => {
  const DB_NAME = 'fireader_db';
  const DB_VERSION = 1;
  let _db = null;

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (e) => {
        const db = e.target.result;

        if (!db.objectStoreNames.contains('history')) {
          const history = db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
          history.createIndex('timestamp', 'timestamp', { unique: false });
        }

        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains('annotations')) {
          const ann = db.createObjectStore('annotations', { keyPath: ['bookId', 'lineNum'] });
          ann.createIndex('bookId', 'bookId', { unique: false });
        }
      };

      req.onsuccess = (e) => { _db = e.target.result; resolve(_db); };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async function tx(storeName, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      let result;
      const req = fn(store);
      // Resolve only once the whole transaction committed, not on the request's
      // success event: quota/abort failures must reach the caller.
      if (req && 'onsuccess' in req) {
        req.onsuccess = (e) => { result = e.target.result; };
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = transaction.onerror = () => {
        reject(transaction.error || new Error('Transaction aborted'));
      };
    });
  }

  async function getAll(storeName) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  // ── History ───────────────────────────────────────────────
  const HISTORY_MAX = 1000;

  async function addHistory(entry) {
    const db = await open();
    await new Promise((resolve) => {
      const transaction = db.transaction('history', 'readwrite');
      const store = transaction.objectStore('history');
      store.add({
        title: entry.title,
        description: entry.description || '',
        lang: entry.lang || 'en',
        source: entry.source || 'Wikipedia',
        domain: entry.domain || 'any',
        extract: entry.extract || '',
        categories: entry.categories || [],
        timestamp: Date.now()
      });
      transaction.oncomplete = resolve;
      transaction.onerror = resolve; // don't fail on history write
    });
    pruneHistory(HISTORY_MAX).catch(() => {}); // best-effort cleanup
  }

  async function pruneHistory(maxKeep) {
    const all = await getAll('history');
    if (all.length <= maxKeep) return;
    // autoIncrement id is monotonic with insertion order → oldest have smallest id
    all.sort((a, b) => a.id - b.id);
    const toDelete = all.length - maxKeep;
    const db = await open();
    return new Promise((resolve) => {
      const transaction = db.transaction('history', 'readwrite');
      const store = transaction.objectStore('history');
      for (let i = 0; i < toDelete; i++) store.delete(all[i].id);
      transaction.oncomplete = resolve;
      transaction.onerror = resolve;
    });
  }

  async function getHistory(limit = 50) {
    const all = await getAll('history');
    return all.slice(-limit).reverse();
  }

  // ── Settings ──────────────────────────────────────────────
  async function getSetting(key) {
    try {
      const result = await tx('settings', 'readonly', (s) => s.get(key));
      return result ? result.value : null;
    } catch {
      return null;
    }
  }

  async function setSetting(key, value) {
    return tx('settings', 'readwrite', (s) => s.put({ key, value }));
  }

  // ── Annotations ───────────────────────────────────────────
  const saveAnnotation = (bookId, lineNum, text) => tx('annotations', 'readwrite', (s) => s.put({ bookId, lineNum, text, timestamp: Date.now() }));
  const deleteAnnotation = (bookId, lineNum) => tx('annotations', 'readwrite', (s) => s.delete([bookId, lineNum]));
  
  async function getAnnotations(bookId) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('annotations', 'readonly');
      const store = transaction.objectStore('annotations');
      const index = store.index('bookId');
      const req = index.getAll(IDBKeyRange.only(bookId));
      req.onsuccess = (e) => {
        const result = {};
        e.target.result.forEach(r => { result[r.lineNum] = r.text; });
        resolve(result);
      };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async function getAllAnnotationsDump() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('annotations', 'readonly');
      const store = transaction.objectStore('annotations');
      const req = store.getAll();
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  return { addHistory, getHistory, getSetting, setSetting, saveAnnotation, deleteAnnotation, getAnnotations, getAllAnnotationsDump };
})();
