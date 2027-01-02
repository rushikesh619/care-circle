// A place with a pin (build sheet step 29; owner decision of 2 Jan 2027, "option A"). Beside
// its name and address a place may keep a Google place id and a pin: a latitude and longitude
// with where they came from.
//   PERSON  the person put the pin there (moved it, or placed it by hand). It is theirs and is
//           kept for good.
//   GOOGLE  the pin is where Google's answer put it. Google's terms let such a position be kept
//           for 30 days, so it is served for 30 days from the moment it was stored and not
//           after; the place id, which may be kept, is what a fresh position is asked with.
// This module is the pure part: what is accepted from a request and what is served.
import { isRecord } from './domain-types.mts';
import { PLACE_ID } from './place-search-rules.mts';
import { ensure } from './rules.mts';

/** How long a position that came from Google may be kept and served. */
export const GOOGLE_PIN_DAYS = 30;
/**
 * When the background job asks Google for the position again: some days before it stops being
 * served, so that a pin does not disappear from a screen while the place still exists.
 */
export const GOOGLE_PIN_REFRESH_DAYS = 25;
const DAY_MS = 86_400_000;
const MAX_ADDRESS = 500;
const MAX_NAME = 200;

export type PinSource = 'PERSON' | 'GOOGLE';
export type StoredPin = { latitude: number; longitude: number; source: PinSource; setAt: Date };
export type StoredPlace = { placeId?: string; pin?: StoredPin };
export type StoredHospitalPlace = StoredPlace & { address?: string };
export type StoredSavedPlace = StoredPlace & { name: string; address?: string };

/** Six decimal places are about 11 centimetres; more is noise that would make pins differ. */
const rounded = (degrees: number) => Math.round(degrees * 1e6) / 1e6;
const onGlobe = (latitude: unknown, longitude: unknown): boolean =>
  typeof latitude === 'number' &&
  typeof longitude === 'number' &&
  Number.isFinite(latitude) &&
  Number.isFinite(longitude) &&
  Math.abs(latitude) <= 90 &&
  Math.abs(longitude) <= 180;

/** A pin as it was stored, or undefined when the stored value is not one. */
function readPin(value: unknown): StoredPin | undefined {
  if (!isRecord(value) || !onGlobe(value.latitude, value.longitude)) return undefined;
  const { latitude, longitude, source, setAt } = value;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return undefined;
  if (source !== 'PERSON' && source !== 'GOOGLE') return undefined;
  if (!(setAt instanceof Date) || Number.isNaN(+setAt)) return undefined;
  return { latitude, longitude, source, setAt };
}

/** Whether a stored pin may still be served: always for a person's, 30 days for Google's. */
const current = (pin: StoredPin, now: Date): boolean =>
  pin.source === 'PERSON' || +now - +pin.setAt < GOOGLE_PIN_DAYS * DAY_MS;

/**
 * For the background job: a pin that came from Google and is `due` to be asked for again, or
 * `expired` and may no longer be kept. null for any other pin, and for what is not a pin.
 */
export function googlePinAge(
  value: unknown,
  now: Date,
): { pin: StoredPin; age: 'due' | 'expired' } | null {
  const pin = readPin(value);
  if (!pin || pin.source !== 'GOOGLE') return null;
  const days = (+now - +pin.setAt) / DAY_MS;
  if (days < GOOGLE_PIN_REFRESH_DAYS) return null;
  return { pin, age: days < GOOGLE_PIN_DAYS ? 'due' : 'expired' };
}

/** A position from Google as a pin stored now. */
export function googlePin(latitude: number, longitude: number, now: Date): StoredPin | null {
  if (!onGlobe(latitude, longitude)) return null;
  return {
    latitude: rounded(latitude),
    longitude: rounded(longitude),
    source: 'GOOGLE',
    setAt: now,
  };
}

/** The stored pin if it may be served now, otherwise undefined. */
export function servedPin(value: unknown, now: Date): StoredPin | undefined {
  const pin = readPin(value);
  return pin && current(pin, now) ? pin : undefined;
}

/**
 * The pin to store for a request. The moment it was set is the server's to say, never the
 * request's: the stored moment is kept when the same pin comes back unchanged and may still be
 * served (a saved form, for example), and is now for anything else.
 */
export function pinInput(value: unknown, stored: unknown, now: Date): StoredPin {
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  const { latitude, longitude, source } = value;
  ensure(
    typeof latitude === 'number' && typeof longitude === 'number' && onGlobe(latitude, longitude),
    422,
    'VALIDATION_FAILED',
  );
  ensure(source === 'PERSON' || source === 'GOOGLE', 422, 'VALIDATION_FAILED');
  const pin: Omit<StoredPin, 'setAt'> = {
      latitude: rounded(latitude),
      longitude: rounded(longitude),
      source,
    },
    before = servedPin(stored, now);
  const unchanged =
    before !== undefined &&
    before.latitude === pin.latitude &&
    before.longitude === pin.longitude &&
    before.source === pin.source;
  return { ...pin, setAt: unchanged && before ? before.setAt : now };
}

/**
 * The place id and pin of a request, as they are stored. A pin from Google needs the place id
 * it belongs to, or there would be nothing to ask a fresh position with.
 */
export function placeInput(
  value: Record<string, unknown>,
  stored: unknown,
  now: Date,
): StoredPlace {
  const place: StoredPlace = {};
  if (value.placeId !== undefined) {
    ensure(
      typeof value.placeId === 'string' && PLACE_ID.test(value.placeId),
      422,
      'VALIDATION_FAILED',
    );
    place.placeId = value.placeId;
  }
  if (value.pin !== undefined)
    place.pin = pinInput(value.pin, isRecord(stored) ? stored.pin : undefined, now);
  ensure(place.pin?.source !== 'GOOGLE' || place.placeId, 422, 'VALIDATION_FAILED');
  return place;
}

/** A stored place as it is served: with its pin only while that pin may be served. */
export function servedPlace(place: Record<string, unknown>, now: Date): Record<string, unknown> {
  if (place.pin === undefined) return place;
  const { pin: _stored, ...rest } = place,
    pin = servedPin(place.pin, now);
  return pin ? { ...rest, pin } : rest;
}

/** An optional address as one line; undefined when it is absent or blank. */
function addressInput(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  ensure(typeof value === 'string', 422, 'VALIDATION_FAILED');
  const address = value.trim().replace(/\s+/g, ' ');
  ensure(address.length <= MAX_ADDRESS, 422, 'VALIDATION_FAILED');
  return address || undefined;
}

/**
 * A place saved for a care circle to pick again: a name, and optionally an address, a place id
 * and a pin. The whole place is given each time; what is left out is not kept.
 */
export function savedPlaceInput(
  value: Record<string, unknown>,
  stored: unknown,
  now: Date,
): StoredSavedPlace {
  ensure(typeof value.name === 'string', 422, 'VALIDATION_FAILED');
  const name = value.name.trim().replace(/\s+/g, ' ');
  ensure(name.length >= 1 && name.length <= MAX_NAME, 422, 'VALIDATION_FAILED');
  const address = addressInput(value.address);
  return { name, ...(address ? { address } : {}), ...placeInput(value, stored, now) };
}

/**
 * Where the preferred hospital is: null clears it; an address, a place id and a pin are each
 * optional, and a place with none of them is stored as null.
 */
export function hospitalPlaceInput(
  value: unknown,
  stored: unknown,
  now: Date,
): StoredHospitalPlace | null {
  if (value === null) return null;
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  const place: StoredHospitalPlace = placeInput(value, stored, now),
    address = addressInput(value.address);
  if (address) place.address = address;
  return Object.keys(place).length ? place : null;
}

/** A group as it is served: the hospital's pin only while it may be served. */
export function withServedHospital<T extends { preferredHospitalPlace?: unknown }>(
  group: T,
  now: Date,
): T {
  return isRecord(group.preferredHospitalPlace)
    ? { ...group, preferredHospitalPlace: servedPlace(group.preferredHospitalPlace, now) }
    : group;
}
