// Links that hand a place over to the device's maps app (owner decision, 25 Dec 2026): no map
// inside Ovi, no API key, no prompt and no setting. Apple devices get an Apple Maps link and
// everything else a Google Maps link; on a phone either one opens the installed app.
//
// Formats, checked against the vendors' documentation on 25 Dec 2026:
//   Apple   https://maps.apple.com/?daddr=<place>   only the destination is required; the
//           start is the device's current position
//   Google  https://www.google.com/maps/dir/?api=1&destination=<place>   api=1 is required
// A place without a pin is sent as text (a name or an address).
//
// A place with a pin (build sheet step 29) goes to the pin itself, checked against Google's
// documentation on 2 Jan 2027; Apple's older link format takes a position the same way:
//   Apple   https://maps.apple.com/?daddr=<latitude>,<longitude>
//   Google  https://www.google.com/maps/dir/?api=1&destination=<latitude>,<longitude>
//           with &destination_place_id=<id> when the place has a Google place id, so that the
//           maps app shows the place by name; `destination` is still required with it
// A place with a Google place id and no pin (a pin that came from Google is served for 30
// days) is sent to Google Maps as text with the place id, and to Apple Maps as text.

/** Longest place text put into a link; Google limits a Maps URL to 2,048 characters. */
export const MAX_PLACE_LENGTH = 300;

/**
 * Whether the browser runs on an iPhone, iPad or Mac, going by its user-agent text. An iPad
 * that asks for desktop sites calls itself a Mac, which is still the right answer here.
 */
export const isAppleDevice = (userAgent: string): boolean =>
  /\b(iPhone|iPad|iPod|Macintosh)\b/.test(userAgent);

/** A directions link to `place`, or null when there is no place to go to. */
export function directionsUrl(place: string, apple: boolean): string | null {
  const text = place.trim().replace(/\s+/g, ' ').slice(0, MAX_PLACE_LENGTH).trim();
  if (!text) return null;
  const destination = encodeURIComponent(text);
  return apple
    ? 'https://maps.apple.com/?daddr=' + destination
    : 'https://www.google.com/maps/dir/?api=1&destination=' + destination;
}

type Pin = { latitude: number; longitude: number };
type Place = {
  facilityName: string;
  address?: string;
  mapUrl?: string;
  placeId?: string;
  pin?: Pin;
};
export type PlaceLink = {
  href: string;
  /**
   * `pasted`: the link saved with the place; `pin`: directions to the place's pin;
   * `directions`: built from its name and address.
   */
  kind: 'pasted' | 'pin' | 'directions';
};

const PLACE_ID = /^[A-Za-z0-9_-]{1,300}$/;
const onGlobe = (pin: Pin): boolean =>
  Number.isFinite(pin.latitude) &&
  Number.isFinite(pin.longitude) &&
  Math.abs(pin.latitude) <= 90 &&
  Math.abs(pin.longitude) <= 180;
/** `&destination_place_id=…` for a well-formed Google place id, otherwise nothing. */
const placeIdPart = (placeId: string | undefined): string =>
  placeId && PLACE_ID.test(placeId) ? '&destination_place_id=' + placeId : '';

/** A directions link to a pin, or null when the pin is not a position on the globe. */
export function pinDirectionsUrl(pin: Pin, apple: boolean, placeId?: string): string | null {
  if (!onGlobe(pin)) return null;
  const position = encodeURIComponent(pin.latitude + ',' + pin.longitude);
  return apple
    ? 'https://maps.apple.com/?daddr=' + position
    : 'https://www.google.com/maps/dir/?api=1&destination=' + position + placeIdPart(placeId);
}

/**
 * The maps link for a saved place (owner decisions, 25 Dec 2026 and 2 Jan 2027): a link someone
 * pasted opens exactly as pasted; otherwise directions to the place's pin when it has one;
 * otherwise directions to its name and address. A pasted link is used only if it is a
 * well-formed https link; anything else falls back to directions.
 */
export function placeLink(place: Place, apple: boolean): PlaceLink | null {
  const pasted = (place.mapUrl ?? '').trim();
  if (pasted) {
    try {
      const url = new URL(pasted);
      if (url.protocol === 'https:') return { href: url.href, kind: 'pasted' };
    } catch {
      // Not a link: fall through to directions.
    }
  }
  const toPin = place.pin ? pinDirectionsUrl(place.pin, apple, place.placeId) : null;
  if (toPin) return { href: toPin, kind: 'pin' };
  const href = directionsUrl(
    [place.facilityName, place.address ?? ''].filter(Boolean).join(', '),
    apple,
  );
  if (!href) return null;
  return { href: apple ? href : href + placeIdPart(place.placeId), kind: 'directions' };
}

type SavedPlace = {
  placeId?: string;
  pin?: Pin & { source: 'PERSON' | 'GOOGLE' };
};

/**
 * The place id and pin to send back when a form that cannot change them is saved (until the
 * place picker exists, forms only edit a place's words). They stay with the place while its
 * name and address are as they were saved; once either is changed they may no longer be where
 * the words say, so they are left out and the server drops them.
 */
export function keptPlace(
  saved: (SavedPlace & { name: string; address?: string }) | null | undefined,
  name: string,
  address: string,
): SavedPlace {
  if (!saved || saved.name !== name.trim() || (saved.address ?? '') !== address.trim()) return {};
  const { placeId, pin } = saved;
  return {
    ...(placeId ? { placeId } : {}),
    ...(pin
      ? { pin: { latitude: pin.latitude, longitude: pin.longitude, source: pin.source } }
      : {}),
  };
}
