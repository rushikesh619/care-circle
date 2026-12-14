// Synthetic-only, one encrypted unconfirmed checklist request per browser profile.
// The nonextractable key is stored in IndexedDB with the ciphertext. This protects against
// casual plaintext inspection, not same-origin script compromise or a stolen browser profile.
import type { CareCommand } from './CareModules';
import { checklistCommand, expiredRetry, journalIdentity } from './retry-journal-rules.mts';
type Envelope = {
  owner: string;
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};
type Saved = { command: CareCommand; createdAt: number; expired: boolean; review: boolean };
const dbName = 'carecircle-retry-journal-v1';
const storeName = 'journal';
const slot = 'pending';
const encoder = new TextEncoder();
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(storeName);
    };
    req.onerror = () => reject(new Error('Retry storage unavailable'));
    req.onblocked = () => reject(new Error('Retry storage blocked'));
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(new Error('Retry storage transaction failed'));
  });
}
async function read(db: IDBDatabase): Promise<Envelope | undefined> {
  const tx = db.transaction(storeName, 'readonly'),
    complete = done(tx);
  const req = tx.objectStore(storeName).get(slot);
  const value = await new Promise<unknown>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as unknown);
    req.onerror = () => reject(new Error('Retry storage read failed'));
  }).catch(async (e: unknown) => {
    await complete.catch(() => {});
    throw e;
  });
  await complete;
  if (value === undefined) return undefined;
  if (
    typeof value !== 'object' ||
    value === null ||
    !('owner' in value) ||
    typeof value.owner !== 'string' ||
    !('key' in value) ||
    !(value.key instanceof CryptoKey) ||
    !('iv' in value) ||
    !(value.iv instanceof Uint8Array) ||
    !('ciphertext' in value) ||
    !(value.ciphertext instanceof ArrayBuffer)
  )
    throw new Error('Retry storage needs review');
  return value as Envelope;
}
async function write(db: IDBDatabase, value?: Envelope) {
  const tx = db.transaction(storeName, 'readwrite'),
    complete = done(tx);
  if (value) tx.objectStore(storeName).put(value, slot);
  else tx.objectStore(storeName).delete(slot);
  await complete;
}
async function ownerOf(identity: string) {
  if (!journalIdentity(identity)) throw new Error('Invalid retry session');
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(identity))),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}
async function exclusive<T>(
  identity: string,
  fn: (db: IDBDatabase, owner: string) => Promise<T>,
): Promise<T> {
  if (!navigator.locks || !globalThis.indexedDB || !crypto.subtle)
    throw new Error('Durable retry unavailable');
  const owner = await ownerOf(identity);
  // lib.dom declares LockManager.request as Promise<any>. The callback is the
  // sole source of the resolved value, and is explicitly constrained to T.
  const result: unknown = await navigator.locks.request(
    'carecircle-retry-journal',
    async (): Promise<T> => {
      const db = await openDb();
      try {
        return await fn(db, owner);
      } finally {
        db.close();
      }
    },
  );
  return result as T;
}
async function decode(value: Envelope): Promise<Saved> {
  const raw: unknown = JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: value.iv, additionalData: encoder.encode(value.owner) },
        value.key,
        value.ciphertext,
      ),
    ),
  );
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('command' in raw) ||
    !('createdAt' in raw) ||
    typeof raw.createdAt !== 'number'
  )
    throw new Error('Retry record needs review');
  const command = checklistCommand(raw.command);
  if (!command) throw new Error('Retry record needs review');
  return {
    command,
    createdAt: raw.createdAt,
    expired: expiredRetry(raw.createdAt),
    review: 'review' in raw && raw.review === true,
  };
}
export function recoverRetry(identity: string) {
  return exclusive(identity, async (db, owner) => {
    const value = await read(db);
    if (!value) return { saved: null, discardedOther: false };
    // Called only after actual authenticated session/group discovery. Never expose another session.
    if (value.owner !== owner) {
      await write(db);
      return { saved: null, discardedOther: true };
    }
    return { saved: await decode(value), discardedOther: false };
  });
}
export function saveRetry(identity: string, command: CareCommand, retry: boolean) {
  return exclusive(identity, async (db, owner) => {
    const value = await read(db);
    if (value) {
      if (value.owner !== owner) throw new Error('Another session has an unconfirmed request');
      const prior = await decode(value);
      if (prior.expired || prior.review) throw new Error('Saved request needs review and discard');
      if (JSON.stringify(prior.command) !== JSON.stringify(checklistCommand(command)))
        throw new Error('An unconfirmed request already exists; reload and review Sync');
      return;
    }
    if (retry) throw new Error('Saved request no longer exists; review authoritative state');
    const checked = checklistCommand(command);
    if (!checked) throw new Error('Unsupported durable request');
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(owner) },
      key,
      encoder.encode(JSON.stringify({ command: checked, createdAt: Date.now() })),
    );
    await write(db, { owner, key, iv, ciphertext });
  });
}
export function removeRetry(identity: string, key?: string) {
  return exclusive(identity, async (db, owner) => {
    const value = await read(db);
    if (!value || value.owner !== owner) return;
    if (key && (await decode(value)).command.key !== key) return;
    await write(db);
  });
}

export function markRetryReview(identity: string, key: string) {
  return exclusive(identity, async (db, owner) => {
    const value = await read(db);
    if (!value || value.owner !== owner) return;
    const prior = await decode(value);
    if (prior.command.key !== key) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(owner) },
      value.key,
      encoder.encode(
        JSON.stringify({ command: prior.command, createdAt: prior.createdAt, review: true }),
      ),
    );
    await write(db, { ...value, iv, ciphertext });
  });
}
