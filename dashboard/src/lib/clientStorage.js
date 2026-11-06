/**
 * Pure JavaScript client storage adapter using standard browser IndexedDB with fallback to localStorage.
 * Zero external dependencies.
 */
const DB_NAME = 'FLOrchestratorDB';
const DB_VERSION = 1;
const STORE_NAME = 'clients';

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => {
      console.warn('[clientStorage] IndexedDB open error, falling back to in-memory/localStorage', request.error);
      resolve(null);
    };
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'client_id' });
      }
    };
  });
}

export async function saveClientsToStorage(clients) {
  if (!Array.isArray(clients)) return false;

  // Save to localStorage as quick fallback
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem('fl_clients_cache', JSON.stringify(clients));
    }
  } catch (e) {
    console.warn('[clientStorage] localStorage write error:', e);
  }

  // Save to IndexedDB
  try {
    const db = await openDB();
    if (!db) return true;

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const client of clients) {
        store.put(client);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = (err) => {
        console.warn('[clientStorage] transaction error:', err);
        resolve(false);
      };
    });
  } catch (err) {
    console.warn('[clientStorage] failed to save to IndexedDB:', err);
    return false;
  }
}

export async function loadClientsFromStorage() {
  try {
    const db = await openDB();
    if (db) {
      const clients = await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
      if (clients && clients.length > 0) {
        return clients;
      }
    }
  } catch (err) {
    console.warn('[clientStorage] failed to read IndexedDB:', err);
  }

  // Fallback to localStorage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem('fl_clients_cache');
      if (raw) return JSON.parse(raw);
    }
  } catch (e) {
    console.warn('[clientStorage] localStorage read error:', e);
  }

  return [];
}

export async function clearClientsFromStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem('fl_clients_cache');
    }
  } catch (e) {}

  try {
    const db = await openDB();
    if (db) {
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch (err) {
    console.warn('[clientStorage] failed to clear IndexedDB:', err);
  }
}

