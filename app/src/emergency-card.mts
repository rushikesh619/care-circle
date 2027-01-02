// Emergency details kept on this device, one encrypted record per care circle, so the Emergency
// view opens with no signal and no session. Same approach as the offline dose queue
// (dose-queue.mts): AES-GCM with a non-extractable key stored next to the ciphertext. That hides
// the contents from casual inspection of the browser's storage, not from same-origin script or
// from someone holding the unlocked device, who can simply open the view.
//
// Every function here is best effort: a browser without IndexedDB or WebCrypto, or with storage
// blocked, keeps no card and the rest of the app works as before.
import { cardStays, parseCard, type EmergencyCard } from './emergency-card-rules.mts';

type Envelope = {
  owner: string;
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};
const dbName = 'carecircle-emergency-card-v1';
const storeName = 'cards';
const lockName = 'carecircle-emergency-card';
const channelName = 'carecircle-emergency-card';
const encoder = new TextEncoder();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(storeName);
    };
    req.onerror = () => reject(new Error('Device storage unavailable'));
    req.onblocked = () => reject(new Error('Device storage blocked'));
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(new Error('Device storage transaction failed'));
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
/** A stable, non-reversible tag for the account and circle a record belongs to. */
async function ownerOf(userId: string, groupId: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        encoder.encode('emergency-card:' + userId.toLowerCase() + ':' + groupId.toLowerCase()),
      ),
    ),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}
/** What another tab did: stored or removed some cards ("changed"), or erased them all ("erased"). */
export type CardsMessage = 'changed' | 'erased';
function announce(kind: CardsMessage) {
  try {
    const ch = new BroadcastChannel(channelName);
    ch.postMessage({ kind });
    ch.close();
  } catch {
    // No BroadcastChannel: other tabs store their own copy with their next snapshot.
  }
}
/** Calls `fn` when another tab stored or erased cards, so this tab reads them again. */
export function onCardsChanged(fn: (kind: CardsMessage) => void) {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(channelName);
  ch.onmessage = (e: MessageEvent<unknown>) => {
    const kind =
      typeof e.data === 'object' && e.data !== null && 'kind' in e.data ? e.data.kind : null;
    if (kind === 'changed' || kind === 'erased') fn(kind);
  };
  return () => ch.close();
}
async function exclusive<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  if (!globalThis.indexedDB || !globalThis.crypto?.subtle)
    throw new Error('Device storage is not available in this browser');
  const run = async () => {
    const db = await openDb();
    try {
      return await fn(db);
    } finally {
      db.close();
    }
  };
  if (!navigator.locks) return run();
  const result: unknown = await navigator.locks.request(lockName, run);
  return result as T;
}
async function decode(value: Envelope): Promise<EmergencyCard | null> {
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
    const card = parseCard(raw);
    // The tag is part of what was encrypted against: a record moved to another key fails here.
    return card && (await ownerOf(card.userId, card.groupId)) === value.owner ? card : null;
  } catch {
    return null;
  }
}
async function encode(card: EmergencyCard): Promise<Envelope> {
  const owner = await ownerOf(card.userId, card.groupId);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(owner) },
    key,
    encoder.encode(JSON.stringify(card)),
  );
  return { owner, key, iv, ciphertext };
}
async function readAll(db: IDBDatabase): Promise<EmergencyCard[]> {
  const tx = db.transaction(storeName, 'readonly'),
    complete = done(tx);
  const req = tx.objectStore(storeName).getAll();
  const values = await new Promise<unknown[]>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as unknown[]);
    req.onerror = () => reject(new Error('Device storage read failed'));
  });
  await complete;
  const cards: EmergencyCard[] = [];
  for (const value of values) {
    const sealed = envelope(value);
    const card = sealed ? await decode(sealed) : null;
    if (card) cards.push(card);
  }
  return cards.sort((a, b) =>
    a.group.recipient.name.localeCompare(b.group.recipient.name, undefined, {
      sensitivity: 'base',
    }),
  );
}

/** Every readable card on this device, by recipient name. Unreadable records are skipped. */
export function listCards(): Promise<EmergencyCard[]> {
  return exclusive(readAll);
}

/** Stores (or replaces) the card of one circle. Resolves once the record is committed. */
export function saveCard(card: EmergencyCard): Promise<void> {
  if (!parseCard(card)) return Promise.reject(new Error('Unsupported emergency card'));
  return exclusive(async (db) => {
    const sealed = await encode(card);
    const tx = db.transaction(storeName, 'readwrite'),
      complete = done(tx);
    tx.objectStore(storeName).put(sealed, card.groupId);
    await complete;
    announce('changed');
  });
}

/**
 * Erases cards and returns the ones that stay. With no arguments every record goes, readable or
 * not. With an account, only that account's cards stay; with its circles too, only for those.
 */
export function eraseCards(keep?: { userId: string; groupIds?: readonly string[] }) {
  return exclusive(async (db) => {
    const kept = keep
      ? (await readAll(db)).filter((card) => cardStays(card, keep.userId, keep.groupIds))
      : [];
    const keys = new Set(kept.map((card) => card.groupId));
    let erased = 0;
    const tx = db.transaction(storeName, 'readwrite'),
      complete = done(tx),
      store = tx.objectStore(storeName);
    const req = store.openKeyCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (typeof cursor.key !== 'string' || !keys.has(cursor.key)) {
        store.delete(cursor.key);
        erased++;
      }
      cursor.continue();
    };
    await complete;
    if (erased) announce(keep ? 'changed' : 'erased');
    return kept;
  });
}
