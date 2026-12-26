// Links that hand a place over to the device's maps app (owner decision, 25 Dec 2026): no map
// inside Ovi, no API key, no prompt and no setting. Apple devices get an Apple Maps link and
// everything else a Google Maps link; on a phone either one opens the installed app.
//
// Formats, checked against the vendors' documentation on 25 Dec 2026:
//   Apple   https://maps.apple.com/?daddr=<place>   only the destination is required; the
//           start is the device's current position
//   Google  https://www.google.com/maps/dir/?api=1&destination=<place>   api=1 is required
// The place is sent as text (a name or an address), never as coordinates.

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

type Place = { facilityName: string; address?: string; mapUrl?: string };
export type PlaceLink = {
  href: string;
  /** `pasted`: the link saved with the place; `directions`: built from its name and address. */
  kind: 'pasted' | 'directions';
};

/**
 * The maps link for a saved place (owner decision, 25 Dec 2026): a link someone pasted opens
 * exactly as pasted; otherwise directions to the place's name and address. A pasted link is
 * used only if it is a well-formed https link; anything else falls back to directions.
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
  const href = directionsUrl(
    [place.facilityName, place.address ?? ''].filter(Boolean).join(', '),
    apple,
  );
  return href ? { href, kind: 'directions' } : null;
}
