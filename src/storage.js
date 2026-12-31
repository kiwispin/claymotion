const DATABASE_NAME = 'claymotion';
const DATABASE_VERSION = 1;
const STORE_NAME = 'projects';
const CURRENT_PROJECT_KEY = 'current';
const UNREADABLE_BACKUP_KEY = 'unreadable-backup';

let databasePromise = null;

function openDatabase() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable.'));
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { databasePromise = null; };
      db.onversionchange = () => { db.close(); databasePromise = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('Could not open ClayMotion database.'));
    request.onblocked = () => reject(new Error('ClayMotion database is blocked by another tab.'));
  });
  databasePromise.catch(() => { databasePromise = null; });
  return databasePromise;
}

function runRequest(mode, callback) {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    let tx;
    let req;
    let result;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    try {
      tx = db.transaction(STORE_NAME, mode);
      req = callback(tx.objectStore(STORE_NAME));
    } catch (err) {
      fail(err);
      return;
    }
    req.onsuccess = () => { result = req.result; };
    req.onerror = () => fail(req.error || tx.error || new Error('Database request failed.'));
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    tx.onerror = () => fail(tx.error || new Error('Database transaction failed.'));
    tx.onabort = () => fail(tx.error || new Error('Database transaction aborted.'));
  }));
}

export function readStoredProject() {
  return runRequest('readonly', (store) => store.get(CURRENT_PROJECT_KEY));
}

export function writeStoredProject(payload) {
  return runRequest('readwrite', (store) => store.put(payload, CURRENT_PROJECT_KEY));
}

export function writeUnreadableBackup(payload) {
  return runRequest('readwrite', (store) => store.put(payload, UNREADABLE_BACKUP_KEY));
}

export function createTabGuard(onTakeover) {
  if (typeof BroadcastChannel === 'undefined') {
    return { dispose() {} };
  }
  const tabId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const channel = new BroadcastChannel('claymotion-tabs');
  let active = true;

  channel.onmessage = (event) => {
    const data = event.data;
    if (active && data?.type === 'claim' && data.tabId !== tabId) {
      active = false;
      onTakeover?.();
    }
  };

  try {
    channel.postMessage({ type: 'claim', tabId });
  } catch {
    // Ignore channel errors on locked-down browsers
  }

  return {
    isActive: () => active,
    reclaim() {
      active = true;
      try {
        channel.postMessage({ type: 'claim', tabId });
      } catch {}
    },
    dispose() {
      channel.close();
    }
  };
}
