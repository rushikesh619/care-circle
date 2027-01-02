// Reading a maps link that a person pasted into the place picker (owner request, 2 Jan 2027:
// "if I have a map link of a location, that location should be captured on my map"). A link
// from Google Maps or Apple Maps is read for the position it names, or failing that for the
// place's name, which is then searched for. Only the two short-link hosts are ever fetched,
// and only to learn where they redirect: nothing else in a pasted link can make this server
// call an address of the sender's choosing.
//
// This module is the pure part: what a link says, with no network.

export type LinkReading =
  | { kind: 'position'; latitude: number; longitude: number; name?: string }
  | { kind: 'query'; query: string }
  /** A short link: where it leads is only known once its redirect has been read. */
  | { kind: 'follow'; url: string };

export const MAX_LINK = 2000;
const MAX_NAME = 200;
const NUMBER = '(-?\\d{1,3}(?:\\.\\d+)?)';
const PAIR = new RegExp('^\\s*' + NUMBER + '\\s*,\\s*' + NUMBER + '\\s*$');

const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl']);
const isGoogle = (host: string) =>
  host === 'maps.google.com' || /^(?:www\.)?google\.(?:[a-z]{2,3})(?:\.[a-z]{2})?$/.test(host);
const isApple = (host: string) => host === 'maps.apple.com';

/** A position on the globe from two numbers as text, or null. */
function position(latitude: string, longitude: string) {
  const lat = Number(latitude),
    lng = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { latitude: lat, longitude: lng }
    : null;
}
/** "20.01,73.81" as a position, or null when the text is anything else. */
function pair(value: string | null) {
  const found = value ? PAIR.exec(value) : null;
  return found ? position(found[1], found[2]) : null;
}
/** Words from a link as one clean line, or '' when there are none. */
function words(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/\+/g, ' ')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}
function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return '';
  }
}

function fromGoogle(url: URL): LinkReading | null {
  const path = url.pathname;
  // /maps/place/<name>/@<view>/data=...!3d<latitude>!4d<longitude>
  const named = /\/maps\/place\/([^/@]+)/.exec(path),
    name = named ? words(decoded(named[1])) : '';
  // The place's own position, when the link carries it, is better than the middle of the view.
  const exact = /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/.exec(path),
    view = /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/.exec(path);
  const at = (exact && position(exact[1], exact[2])) || (view && position(view[1], view[2]));
  // A name that is itself a position ("/maps/place/20.01,73.81") is not a name.
  const spot = pair(name);
  if (at) return { kind: 'position', ...at, ...(name && !spot ? { name } : {}) };
  if (spot) return { kind: 'position', ...spot };
  for (const key of ['q', 'query', 'destination', 'daddr', 'll', 'center']) {
    const value = url.searchParams.get(key),
      here = pair(value);
    if (here) return { kind: 'position', ...here };
    if (value && key !== 'll' && key !== 'center' && words(value))
      return { kind: 'query', query: words(value) };
  }
  return name ? { kind: 'query', query: name } : null;
}

function fromApple(url: URL): LinkReading | null {
  const name = words(url.searchParams.get('name') ?? url.searchParams.get('q'));
  for (const key of ['coordinate', 'll', 'destination', 'daddr', 'center']) {
    const here = pair(url.searchParams.get(key));
    if (here) return { kind: 'position', ...here, ...(name && !pair(name) ? { name } : {}) };
  }
  const q = pair(url.searchParams.get('q'));
  if (q) return { kind: 'position', ...q };
  for (const key of ['address', 'q', 'destination', 'daddr', 'query']) {
    const value = words(url.searchParams.get(key));
    if (value) return { kind: 'query', query: value };
  }
  return null;
}

/** What a pasted link says, or null when it is not a maps link this server reads. */
export function readMapLink(text: unknown): LinkReading | null {
  if (typeof text !== 'string' || text.length > MAX_LINK) return null;
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || (url.port && url.port !== '443')) return null;
  const host = url.hostname.toLowerCase();
  if (SHORT_HOSTS.has(host)) {
    // goo.gl is a general shortener; only its maps links are followed.
    if (host === 'goo.gl' && !url.pathname.startsWith('/maps/')) return null;
    if (url.pathname.length < 2) return null;
    return { kind: 'follow', url: 'https://' + host + url.pathname + url.search };
  }
  if (isGoogle(host)) {
    if (host !== 'maps.google.com' && !url.pathname.startsWith('/maps')) return null;
    return fromGoogle(url);
  }
  if (isApple(host)) return fromApple(url);
  return null;
}
