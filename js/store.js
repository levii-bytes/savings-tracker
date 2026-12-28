// The whole app state is one IndexedDB record. update() reads, changes and writes it
// inside a single transaction, so two open tabs cannot overwrite each other's entries.
import { emptyState } from './core.js';

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('ipon') : null;
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('ipon', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function read() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction('kv').objectStore('kv').get('state');
    req.onsuccess = () => resolve(req.result ?? emptyState());
    req.onerror = () => reject(req.error);
  });
}

/** fn may mutate the state it is given, or return a replacement. Resolves once saved. */
export async function update(fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('kv', 'readwrite');
    const kv = t.objectStore('kv');
    let next;
    let failure;
    const req = kv.get('state');
    req.onsuccess = () => {
      try {
        const current = req.result ?? emptyState();
        next = fn(current) ?? current;
        kv.put(next, 'state');
      } catch (err) {
        failure = err;
        t.abort();
      }
    };
    t.oncomplete = () => {
      channel?.postMessage('changed');
      resolve(next);
    };
    t.onabort = () => reject(failure ?? t.error);
  });
}

export function onExternalChange(fn) {
  channel?.addEventListener('message', fn);
}
