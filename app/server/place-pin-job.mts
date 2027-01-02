// The background job for pins that came from Google (owner decision 2 Jan 2027, option A).
// Google's terms let such a position be kept for 30 days. Some days before that, the job asks
// Google for the place's position again by its place id, which may be kept, and stores the
// fresh one. A pin is removed from the database when Google no longer knows the place, and
// when its 30 days are over and no fresh position could be had (no key in this process, Google
// unreachable, or no place id). A pin the person put there is never touched.
//
// It changes the pin only: no version is raised, so a form open on a screen still saves, and
// nothing is notified. It runs with every reconcile pass and does a bounded amount of work.
import { GOOGLE_PIN_REFRESH_DAYS, googlePin, googlePinAge } from './place-rules.mts';
import { PLACE_ID } from './place-search-rules.mts';
import type { PlaceSearch } from './place-search.mts';
import { isRecord } from './domain-types.mts';
import { Fault } from './rules.mts';

/** Where a place with a pin is kept: the collection, the field that holds the place ('' when
 * the record itself is the place) and the field that names its care circle. */
export const PIN_PLACES = [
  { collection: 'tasks', field: 'location', group: 'groupId' },
  { collection: 'care_groups', field: 'preferredHospitalPlace', group: '_id' },
  { collection: 'saved_places', field: '', group: 'groupId' },
] as const;
/** The most pins of one kind looked at in one pass; the rest wait for the next pass. */
export const PINS_PER_PASS = 20;
const DAY_MS = 86_400_000;

/** The part of the database the job uses; the real one and a test's stand-in both fit. */
export type PinStore = {
  collection(name: string): {
    find(filter: object): { limit(count: number): { toArray(): Promise<unknown[]> } };
    updateOne(filter: object, update: object): Promise<unknown>;
  };
};
/** A fresh position, `gone` when Google no longer knows the place, `unavailable` otherwise. */
export type PinLookup = (
  placeId: string,
) => Promise<{ latitude: number; longitude: number } | 'gone' | 'unavailable'>;

/** Asks the search service for a place's position; it carries no person's search session. */
export const pinLookup =
  (search: PlaceSearch): PinLookup =>
  async (placeId) => {
    try {
      const place = await search.details(placeId);
      return { latitude: place.latitude, longitude: place.longitude };
    } catch (error) {
      return error instanceof Fault && error.status === 404 ? 'gone' : 'unavailable';
    }
  };

export type PinJobResult = { refreshed: number; removed: number; deferred: number };

/**
 * One pass. `lookup` is null when this process has no key for Google. `groupId`, when given,
 * keeps the pass inside one care circle (QA workers).
 */
export async function refreshGooglePins(
  store: PinStore,
  lookup: PinLookup | null,
  now: Date,
  groupId?: unknown,
): Promise<PinJobResult> {
  const result: PinJobResult = { refreshed: 0, removed: 0, deferred: 0 };
  const due = new Date(+now - GOOGLE_PIN_REFRESH_DAYS * DAY_MS);
  for (const { collection, field, group } of PIN_PLACES) {
    const at = field ? field + '.pin' : 'pin',
      records = store.collection(collection);
    const rows = await records
      .find({
        [at + '.source']: 'GOOGLE',
        [at + '.setAt']: { $lt: due },
        ...(groupId === undefined ? {} : { [group]: groupId }),
      })
      .limit(PINS_PER_PASS)
      .toArray();
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const place = field ? row[field] : row,
        found = isRecord(place) ? googlePinAge(place.pin, now) : null;
      if (!isRecord(place) || !found) continue;
      // Only the pin that was read is changed: one set again in the meantime is left alone.
      const same = { _id: row._id, [at + '.setAt']: found.pin.setAt };
      const remove = async () => {
        await records.updateOne(same, { $unset: { [at]: '' } });
        result.removed++;
      };
      const placeId =
        typeof place.placeId === 'string' && PLACE_ID.test(place.placeId) ? place.placeId : null;
      const answer = lookup && placeId ? await lookup(placeId) : 'unavailable';
      if (answer === 'gone') await remove();
      else if (answer === 'unavailable') {
        if (found.age === 'expired') await remove();
        else result.deferred++;
      } else {
        const pin = googlePin(answer.latitude, answer.longitude, now);
        if (pin) {
          await records.updateOne(same, { $set: { [at]: pin } });
          result.refreshed++;
        } else await remove();
      }
    }
  }
  return result;
}
