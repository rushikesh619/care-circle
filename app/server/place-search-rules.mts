// Place search (owner decisions, 31 Dec 2026 and 2 Jan 2027): the suggestions and the chosen
// place come from Google's Places API (New), asked by this server, never by the browser. The
// proof of 2 Jan showed why: the map runs in a closed-off frame with no web address of its own,
// and a browser key limited to Ovi's website is refused there. Asking from the server also
// means Google sees the search text and nothing else: no account, no device, no address of
// the person who typed it.
//
// This module is the pure part: what is sent to Google and what is accepted back. Google's
// answer is outside data: every field is checked and cut to size before it is passed on.
import { isRecord } from './domain-types.mts';

/** A Google place id: letters, digits, `_` and `-`; they are usually under 100 characters. */
export const PLACE_ID = /^[A-Za-z0-9_-]{1,300}$/;

export const MIN_QUERY = 3;
export const MAX_QUERY = 120;
export const MAX_SUGGESTIONS = 5;
const MAX_NAME = 200;
const MAX_DETAIL = 300;
const MAX_ADDRESS = 500;

export const SUGGESTIONS_URL = 'https://places.googleapis.com/v1/places:autocomplete';
export const SUGGESTION_FIELDS =
  'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,' +
  'suggestions.placePrediction.structuredFormat';
// The place's name is taken from the suggestion the person chose; asking Google for it again
// (`displayName`) would be billed at a higher rate than the address and the position.
export const DETAIL_FIELDS = 'id,formattedAddress,location';

// Results in and around India come first; places elsewhere can still be found. The box is
// mainland India and its islands, rounded outwards.
const INDIA = {
  rectangle: {
    low: { latitude: 6, longitude: 68 },
    high: { latitude: 37.5, longitude: 97.5 },
  },
};

export type PlaceSuggestion = { placeId: string; name: string; detail?: string };
export type PlaceDetails = {
  placeId: string;
  address?: string;
  latitude: number;
  longitude: number;
};

/** Text as one line without control characters, cut to `max`; '' when it is not text. */
function line(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** The search text as it is sent: one line, or null when it is too short or too long. */
export function cleanQuery(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_QUERY * 4) return null;
  const text = line(value, MAX_QUERY + 1);
  return text.length >= MIN_QUERY && text.length <= MAX_QUERY ? text : null;
}

/**
 * The body of a suggestions request. The session token is a UUID the screen makes up for one
 * search; Google bills the keystrokes of a session, and the details request that ends it, as one.
 */
export function suggestionRequest(query: string, sessionToken: string) {
  return {
    input: query,
    sessionToken,
    languageCode: 'en',
    regionCode: 'in',
    locationBias: INDIA,
  };
}

/**
 * The address of a place-details request; the id must have passed PLACE_ID. A request that ends
 * a person's search carries that search's session; the background job that asks for a place's
 * position again has none.
 */
export function detailsUrl(placeId: string, sessionToken?: string): string {
  return (
    'https://places.googleapis.com/v1/places/' +
    encodeURIComponent(placeId) +
    '?languageCode=en&regionCode=in' +
    (sessionToken ? '&sessionToken=' + encodeURIComponent(sessionToken) : '')
  );
}

/** The places among Google's suggestions, at most five; anything malformed is left out. */
export function readSuggestions(answer: unknown): PlaceSuggestion[] {
  if (!isRecord(answer) || !Array.isArray(answer.suggestions)) return [];
  const list: unknown[] = answer.suggestions;
  const found: PlaceSuggestion[] = [];
  for (const entry of list) {
    if (found.length === MAX_SUGGESTIONS) break;
    const place = isRecord(entry) ? entry.placePrediction : null;
    if (!isRecord(place) || typeof place.placeId !== 'string' || !PLACE_ID.test(place.placeId))
      continue;
    const format: Record<string, unknown> = isRecord(place.structuredFormat)
      ? place.structuredFormat
      : {};
    const main = isRecord(format.mainText) ? line(format.mainText.text, MAX_NAME) : '',
      whole = isRecord(place.text) ? line(place.text.text, MAX_NAME) : '',
      detail = isRecord(format.secondaryText) ? line(format.secondaryText.text, MAX_DETAIL) : '',
      name = main || whole;
    if (!name) continue;
    found.push({ placeId: place.placeId, name, ...(main && detail ? { detail } : {}) });
  }
  return found;
}

/** The place Google returned, or null when the answer has no usable position. */
export function readDetails(answer: unknown, asked: string): PlaceDetails | null {
  if (!isRecord(answer) || !isRecord(answer.location)) return null;
  const { latitude, longitude } = answer.location;
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    return null;
  // Google may answer with a newer id for the same place; keep it when it is well formed.
  const placeId = typeof answer.id === 'string' && PLACE_ID.test(answer.id) ? answer.id : asked,
    address = line(answer.formattedAddress, MAX_ADDRESS);
  return { placeId, ...(address ? { address } : {}), latitude, longitude };
}
