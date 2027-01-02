// Profile pictures on screen. A list of members says who has a picture and which version; the
// picture itself is asked for once, when it is first drawn, and kept in memory for as long as
// the app is open. Nothing is written to the device, and signing out forgets them all.
import { useEffect, useSyncExternalStore } from 'react';
import type { ProfilePicture } from './api-types';
import { pictureKey } from './picture-rules.mts';

type Loader = (userId: string) => Promise<ProfilePicture>;
/** After a failed request (offline, or not allowed) the picture is not asked for again so soon. */
const RETRY_AFTER_MS = 60_000;

let loader: Loader | null = null;
const ready = new Map<string, string>(),
  loading = new Set<string>(),
  failed = new Map<string, number>(),
  listeners = new Set<() => void>();

const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const asUrl = (image: string) => 'data:image/jpeg;base64,' + image;

/** Set once the app can make requests; null while nobody is signed in. */
export function setPictureLoader(next: Loader | null) {
  loader = next;
}

/** Forgets every picture: at sign-out, and when another person signs in. */
export function clearPictures() {
  ready.clear();
  loading.clear();
  failed.clear();
  changed();
}

/** Keeps a picture this device has just saved, so it is shown without asking for it again. */
export function rememberPicture(userId: string, version: number, image: string) {
  ready.set(pictureKey(userId, version), asUrl(image));
  changed();
}

function load(userId: string, version: number) {
  const key = pictureKey(userId, version),
    since = failed.get(key);
  if (!loader || ready.has(key) || loading.has(key)) return;
  if (since !== undefined && Date.now() - since < RETRY_AFTER_MS) return;
  loading.add(key);
  loader(userId)
    .then((picture) => {
      // Still wanted: sign-out may have emptied the store while the request was on its way.
      if (!loading.has(key)) return;
      // A newer picture than the list knew of is kept under its own version.
      ready.set(pictureKey(userId, picture.version), asUrl(picture.image));
      if (picture.version !== version) failed.set(key, Date.now());
      else failed.delete(key);
    })
    .catch(() => {
      if (loading.has(key)) failed.set(key, Date.now());
    })
    .finally(() => {
      loading.delete(key);
      changed();
    });
}

/**
 * The picture of `userId` as an image address, or null while there is none to show (no
 * picture, not loaded yet, or not allowed): the caller then shows initials.
 */
export function usePicture(userId: string | undefined, version: number | undefined) {
  const key = userId && version ? pictureKey(userId, version) : '';
  const url = useSyncExternalStore(subscribe, () => (key ? (ready.get(key) ?? null) : null));
  useEffect(() => {
    if (userId && version) load(userId, version);
  }, [userId, version]);
  return url;
}
