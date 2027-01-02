// Durable offline dose queue (Phase 4b). One encrypted record per queued Taken/Skipped action,
// keyed by its idempotency key. Records belong to an account (not a session), so a queued dose
// survives the session lock and is sent once the same person signs in again; another account
// on this browser can neither read nor send them. As with the retry journal, the nonextractable
// key is stored next to the ciphertext: this hides contents from casual inspection, not from
// same-origin script or a stolen browser profile.
import { queuedDose, type QueuedDose } from './dose-queue-rules.mts';

type Envelope = {
  owner: string;
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};
const dbName = 'carecircle-dose-queue-v1';
const storeName = 'queue';
const encoder = new TextEncoder();
const account = /^[a-f0-9]{24}$/i;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(storeName);
    };
    req.onerror = () => reject(new Error('Offline storage unavailable'));
    req.onblocked = () => reject(new Error('Offline storage blocked'));
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(new Error('Offline storage transaction failed'));
  });
}
function envelope(value: unknown): Envelope | null {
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
    return null;
  return value as Envelope;
}
async function readAll(db: IDBDatabase): Promise<Envelope[]> {
  const tx = db.transaction(storeName, 'readonly'),
    complete = done(tx);
  const req = tx.objectStore(storeName).getAll();
  const values = await new Promise<unknown[]>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as unknown[]);
    req.onerror = () => reject(new Error('Offline storage read failed'));
  });
  await complete;
  return values.map(envelope).filter((x): x is Envelope => x !== null);
}
async function ownerOf(userId: string) {
  if (!account.test(userId)) throw new Error('Offline queue needs a signed-in account');
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', encoder.encode('dose-queue:' + userId.toLowerCase())),
    ),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}
async function exclusive<T>(
  userId: string,
  fn: (db: IDBDatabase, owner: string) => Promise<T>,
): Promise<T> {
  if (!navigator.locks || !globalThis.indexedDB || !crypto.subtle)
    throw new Error('Offline storage is not available in this browser');
  const owner = await ownerOf(userId);
  const result: unknown = await navigator.locks.request('carecircle-dose-queue', async () => {
    const db = await openDb();
    try {
      return await fn(db, owner);
    } finally {
      db.close();
    }
  });
  return result as T;
}
async function decode(value: Envelope): Promise<QueuedDose | null> {
  try {
    const raw: unknown = JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: value.iv, additionalData: encoder.encode(value.owner) },
          value.key,
          value.ciphertext,
        ),
      ),
    );
    return queuedDose(raw);
  } catch {
    return null;
  }
}
async function encode(owner: string, entry: QueuedDose): Promise<Envelope> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(owner) },
    key,
    encoder.encode(JSON.stringify(entry)),
  );
  return { owner, key, iv, ciphertext };
}
async function write(db: IDBDatabase, key: string, value?: Envelope) {
  const tx = db.transaction(storeName, 'readwrite'),
    complete = done(tx);
  if (value) tx.objectStore(storeName).put(value, key);
  else tx.objectStore(storeName).delete(key);
  await complete;
  announce('changed');
}
async function mine(db: IDBDatabase, owner: string) {
  const out: QueuedDose[] = [];
  for (const value of await readAll(db)) {
    if (value.owner !== owner) continue;
    const entry = await decode(value);
    if (entry) out.push(entry);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

// Other tabs of this browser refresh their queue (and, after a send, their records) when told;
// the message carries no dose, circle or account details.
const channelName = 'carecircle-dose-queue';
function announce(kind: 'changed' | 'synced') {
  try {
    const ch = new BroadcastChannel(channelName);
    ch.postMessage({ kind });
    ch.close();
  } catch {
    // No BroadcastChannel: other tabs catch up on their 30-second check.
  }
}
/** Calls `fn` when another tab changed the queue ("changed") or sent actions ("synced"). */
export function onQueueMessage(fn: (kind: 'changed' | 'synced') => void) {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(channelName);
  ch.onmessage = (e: MessageEvent<unknown>) => {
    const kind =
      typeof e.data === 'object' && e.data !== null && 'kind' in e.data ? e.data.kind : null;
    if (kind === 'changed' || kind === 'synced') fn(kind);
  };
  return () => ch.close();
}
/** Tells other tabs that this tab sent queued actions, so they reload their records. */
export function announceSynced() {
  announce('synced');
}

/** This account's queued dose actions, oldest first. Unreadable records are skipped. */
export function listQueued(userId: string) {
  return exclusive(userId, (db, owner) => mine(db, owner));
}

/** Number of stored records that belong to any other account on this browser. */
export function countOtherAccounts(userId: string) {
  return exclusive(userId, async (db, owner) => {
    return (await readAll(db)).filter((v) => v.owner !== owner).length;
  });
}

/** Deletes every record of other accounts (after this account's user confirmed it). */
export function removeOtherAccounts(userId: string) {
  return exclusive(userId, async (db, owner) => {
    const tx = db.transaction(storeName, 'readwrite'),
      complete = done(tx),
      store = tx.objectStore(storeName);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const value = envelope(cursor.value);
      if (!value || value.owner !== owner) cursor.delete();
      cursor.continue();
    };
    await complete;
    announce('changed');
  });
}

/**
 * Sends one waiting replay at a time across all tabs: `fn` runs only if no other tab is replaying
 * (returns false when another tab holds the replay).
 */
export async function withReplayLock(fn: () => Promise<void>): Promise<boolean> {
  if (!navigator.locks) {
    await fn();
    return true;
  }
  const ran: unknown = await navigator.locks.request(
    'carecircle-dose-replay',
    { ifAvailable: true },
    async (lock) => {
      if (!lock) return false;
      await fn();
      return true;
    },
  );
  return ran === true;
}

/**
 * Saves a new offline action. Refused when this account already has an action for the same dose
 * (one active pending action per dose). Resolves only after the record is committed.
 */
export function enqueueDose(userId: string, entry: QueuedDose) {
  const checked = queuedDose(entry);
  if (!checked || checked.state !== 'PENDING') throw new Error('Unsupported offline action');
  return exclusive(userId, async (db, owner) => {
    if ((await mine(db, owner)).some((q) => q.doseId === checked.doseId))
      throw new Error('This dose already has an action waiting to sync.');
    await write(db, checked.key, await encode(owner, checked));
  });
}

/** Replaces this account's entry with the same key (state changes). No-op if it is gone. */
export function updateQueued(userId: string, entry: QueuedDose) {
  const checked = queuedDose(entry);
  if (!checked) throw new Error('Unsupported offline action');
  return exclusive(userId, async (db, owner) => {
    if (!(await mine(db, owner)).some((q) => q.key === checked.key)) return;
    await write(db, checked.key, await encode(owner, checked));
  });
}

/** Removes this account's entry with this key (sent, or discarded by the user). */
export function removeQueued(userId: string, key: string) {
  return exclusive(userId, async (db, owner) => {
    if (!(await mine(db, owner)).some((q) => q.key === key)) return;
    await write(db, key);
  });
}
