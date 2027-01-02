// The place picker (build sheet step 31): what a person searched, chose or pinned becomes the
// place a form saves. The picker talks to three things: Ovi's server for suggestions, a chosen
// place's address and position, and the place a pasted maps link names; the map in its
// closed-off frame (server/place-frame.mts), by messages; and the device, for where it is.
// This module is the pure part: it decides what the place is after each of those answers, and
// what a message from the frame may be.

export type PinSource = 'PERSON' | 'GOOGLE';
export type PickedPin = { latitude: number; longitude: number; source: PinSource };
/** The place as the picker hands it to a form. */
export type PickedPlace = { name: string; address: string; placeId?: string; pin?: PickedPin };

/** Fewer letters than this are not searched for. */
export const MIN_SEARCH = 3;
export const MAX_SEARCH = 120;
/** How long typing must pause before a search is sent. */
export const SEARCH_DELAY_MS = 400;
/** The map's zoom for one place, and for a person's own position. */
export const PLACE_ZOOM = 17;

/** Whether the text in the search box is a pasted link and not words to search for. */
export const isMapLink = (text: string): boolean => /^https?:\/\/\S+$/i.test(text.trim());

/** The words to search for, or null when there are too few to search. */
export function searchText(text: string): string | null {
  const words = text.trim().replace(/\s+/g, ' ').slice(0, MAX_SEARCH).trim();
  return words.length >= MIN_SEARCH && !isMapLink(words) ? words : null;
}

const onGlobe = (latitude: unknown, longitude: unknown): boolean =>
  typeof latitude === 'number' &&
  typeof longitude === 'number' &&
  Number.isFinite(latitude) &&
  Number.isFinite(longitude) &&
  Math.abs(latitude) <= 90 &&
  Math.abs(longitude) <= 180;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export type FrameMessage =
  | { type: 'loaded' }
  | { type: 'ready' }
  | { type: 'failed' }
  | { type: 'moved'; latitude: number; longitude: number };

/**
 * A message from the map frame, or null for anything else. The frame runs Google's code, so
 * its messages are outside data: only the four known kinds are read, and of a move only a
 * position on the globe.
 */
export function frameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data) || data.ovi !== 'place-frame') return null;
  if (data.type === 'loaded' || data.type === 'ready' || data.type === 'failed')
    return { type: data.type };
  if (data.type !== 'moved' || !onGlobe(data.latitude, data.longitude)) return null;
  const { latitude, longitude } = data;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  return { type: 'moved', latitude, longitude };
}

/** What the app tells the frame: show this position under the pin. */
export const showMessage = (at: { latitude: number; longitude: number }, zoom = PLACE_ZOOM) => ({
  ovi: 'place-frame',
  type: 'show',
  latitude: at.latitude,
  longitude: at.longitude,
  zoom,
});

type Suggestion = { placeId: string; name: string };
type Details = { placeId: string; address?: string; latitude: number; longitude: number };

/** A suggestion the person chose, with what the server found out about it. */
export function chosenPlace(suggestion: Suggestion, details: Details): PickedPlace {
  return {
    name: suggestion.name,
    address: details.address ?? '',
    placeId: details.placeId,
    pin: { latitude: details.latitude, longitude: details.longitude, source: 'GOOGLE' },
  };
}

/**
 * The person moved the map under the pin, or tapped a spot: the pin is now theirs. The place
 * keeps its name, address and place id: it is the same place, pinned more exactly.
 */
export function withMovedPin(place: PickedPlace, latitude: number, longitude: number): PickedPlace {
  return { ...place, pin: { latitude, longitude, source: 'PERSON' } };
}

/**
 * A position from somewhere else (a pasted link, or where the device is): the pin is the
 * person's, and a place id from an earlier choice no longer belongs to it.
 *
 * A link may name its place. That name fills an empty name. It also replaces the words of a
 * suggestion chosen before it (known by the place id), address included: they describe the
 * other place. Words the person typed for a place without a place id are never replaced, and
 * the device's position, which names nothing, changes no words.
 */
export function withOwnPosition(
  place: PickedPlace,
  at: { latitude: number; longitude: number },
  name = '',
): PickedPlace {
  const pin: PickedPin = { latitude: at.latitude, longitude: at.longitude, source: 'PERSON' };
  if (name && place.placeId) return { name, address: '', pin };
  return { name: place.name.trim() ? place.name : name, address: place.address, pin };
}

/**
 * The preferred hospital's place as a form sends it: its address and pin, or null when there
 * is neither.
 */
export function hospitalPlaceBody(
  place: Pick<PickedPlace, 'placeId' | 'pin'>,
  address: string,
): { address?: string; placeId?: string; pin?: PickedPin } | null {
  const body = { ...(address.trim() ? { address: address.trim() } : {}), ...pinFields(place, '') };
  return Object.keys(body).length ? body : null;
}

/**
 * What a form sends of the place's pin and link. A pin replaces a pasted link: the card then
 * offers directions to the pin. Without a pin the link, if any, is sent as it was.
 */
export function pinFields(
  place: Pick<PickedPlace, 'placeId' | 'pin'>,
  mapUrl: string,
): { placeId?: string; pin?: PickedPin; mapUrl?: string } {
  const { pin, placeId } = place;
  if (pin)
    return {
      // A pin where Google has the place is only kept with the place's id.
      ...(placeId ? { placeId } : {}),
      pin: { latitude: pin.latitude, longitude: pin.longitude, source: pin.source },
    };
  return mapUrl.trim() ? { mapUrl: mapUrl.trim() } : {};
}

/** The place a saved record holds, as the picker starts from it. */
export function savedPick(
  saved:
    | { placeId?: string; pin?: { latitude: number; longitude: number; source: PinSource } }
    | null
    | undefined,
): Pick<PickedPlace, 'placeId' | 'pin'> {
  const pin = saved?.pin;
  if (!pin) return {};
  return {
    ...(saved.placeId ? { placeId: saved.placeId } : {}),
    pin: { latitude: pin.latitude, longitude: pin.longitude, source: pin.source },
  };
}

/** One line about the pin, for the form and the picker. */
export function pinLine(pin: PickedPin | undefined): string {
  if (!pin) return 'No pin yet';
  return pin.source === 'PERSON' ? 'Pin placed by you' : 'Pin where Google Maps has the place';
}

/** Whether the picker has anything to hand back. */
export const canUse = (place: PickedPlace): boolean => !!place.pin || !!place.name.trim();

/** The status code of a failed request, when the error carries one. */
const statusOf = (error: unknown): number | undefined =>
  isRecord(error) && typeof error.status === 'number'
    ? error.status
    : error instanceof Error && 'status' in error && typeof error.status === 'number'
      ? error.status
      : undefined;

/** What to tell the person when a search, a choice or a link failed. */
export function searchProblem(error: unknown, what: 'search' | 'place' | 'link'): string {
  const status = statusOf(error);
  if (status === 429) return 'That was a lot of searching. Wait a minute, then try again.';
  if (what === 'link' && status === 422)
    return 'That link does not name a place Ovi can read. Search for the place by name instead.';
  if (what === 'place' && status === 404)
    return 'That place has no position on the map. Choose another, or move the map to it.';
  return 'Search is not available right now. You can still move the map to the place.';
}

/** What to tell the person when the device did not say where it is. */
export function locationProblem(code: number | undefined): string {
  // 1: the person, or a setting, refused.
  if (code === 1)
    return 'This device did not share where it is. Allow location for this site, or move the map to the place.';
  return 'This device could not tell where it is. Move the map to the place instead.';
}

// Saved places (build sheet step 32): the places a care circle goes to again and again. The
// picker lists them first; a place is copied from the list, never pointed at, so changing or
// removing a saved place changes nothing that was already planned.

/** A saved place as the circle's list gives it. */
export type SavedPlaceLike = {
  id: string;
  name: string;
  address?: string;
  placeId?: string;
  pin?: { latitude: number; longitude: number; source: PinSource };
};
/** How many saved places the picker shows before anything is typed. */
export const SAVED_SHOWN = 5;

const words = (text: string): string[] => text.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * The saved places to show for what is typed: all of them (up to `limit`) for an empty box,
 * otherwise those whose name or address holds every typed word. A pasted link matches none.
 */
export function matchingSaved<T extends SavedPlaceLike>(
  text: string,
  list: readonly T[],
  limit = SAVED_SHOWN,
): T[] {
  if (isMapLink(text)) return [];
  const typed = words(text);
  return list
    .filter((place) => {
      const held = (place.name + ' ' + (place.address ?? '')).toLowerCase();
      return typed.every((word) => held.includes(word));
    })
    .slice(0, limit);
}

/** A saved place as the picker holds it once chosen: a copy, with the pin as it was saved. */
export function pickedFromSaved(saved: SavedPlaceLike): PickedPlace {
  return { name: saved.name, address: saved.address ?? '', ...savedPick(saved) };
}

/** The place as the circle's list takes it: a name, and what else there is. */
export function savedPlaceBody(place: PickedPlace): {
  name: string;
  address?: string;
  placeId?: string;
  pin?: PickedPin;
} {
  return {
    name: place.name.trim().replace(/\s+/g, ' '),
    ...(place.address.trim() ? { address: place.address.trim() } : {}),
    ...pinFields(place, ''),
  };
}

/** Whether the list already has a place of this name (however it is capitalised or spaced). */
export function savedByName(name: string, list: readonly SavedPlaceLike[]): boolean {
  const wanted = words(name).join(' ');
  return !!wanted && list.some((place) => words(place.name).join(' ') === wanted);
}

/**
 * The key a write is sent with, so that sending it again after no answer does not do it
 * twice: the same key for the same content, a new key once the content differs.
 */
export function retryKey(
  last: { content: string; key: string } | null,
  content: string,
  fresh: () => string,
): { content: string; key: string } {
  return last && last.content === content ? last : { content, key: fresh() };
}
