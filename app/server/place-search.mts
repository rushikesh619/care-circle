// The server's side of place search: the only code that talks to Google's Places API. The key
// (GOOGLE_MAPS_SERVER_KEY) never reaches a browser, so it carries no website limit; in Google
// Cloud it is limited to Places API (New). What is sent and what is accepted back is decided in
// place-search-rules.mts.
import { log, type Logger } from './log.mts';
import { Fault } from './rules.mts';
import { readMapLink } from './map-link-rules.mts';
import {
  DETAIL_FIELDS,
  SUGGESTIONS_URL,
  SUGGESTION_FIELDS,
  detailsUrl,
  readDetails,
  readSuggestions,
  suggestionRequest,
  type PlaceDetails,
  type PlaceSuggestion,
} from './place-search-rules.mts';

export type PlaceSearch = {
  suggest(query: string, sessionToken: string): Promise<PlaceSuggestion[]>;
  details(placeId: string, sessionToken?: string): Promise<PlaceDetails>;
};

/** How long Google may take before the person is told that search is unavailable. */
export const GOOGLE_TIMEOUT_MS = 5000;

/** The server key, or null when it is missing or does not look like a key. */
export function serverKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = (env.GOOGLE_MAPS_SERVER_KEY ?? '').trim();
  return /^[A-Za-z0-9_-]{30,100}$/.test(key) ? key : null;
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Asks Google and returns its JSON answer. Anything that is not a plain success is a fault the
 * person can be told about; only the step and Google's status code are logged, never the text
 * that was searched for or the place that was asked about.
 */
async function ask(
  fetcher: Fetcher,
  logger: Logger,
  step: 'suggestions' | 'details',
  url: string,
  init: RequestInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS) });
  } catch {
    logger.warn('place_search', { step, outcome: 'unreachable' });
    throw new Fault(503, 'PLACE_SEARCH_UNAVAILABLE');
  }
  if (step === 'details' && (response.status === 400 || response.status === 404)) {
    // Google does not know the id, or no longer does.
    throw new Fault(404, 'RESOURCE_NOT_FOUND');
  }
  if (!response.ok) {
    logger.warn('place_search', { step, outcome: 'refused', status: response.status });
    throw new Fault(503, 'PLACE_SEARCH_UNAVAILABLE');
  }
  try {
    const answer: unknown = await response.json();
    return answer;
  } catch {
    logger.warn('place_search', { step, outcome: 'unreadable' });
    throw new Fault(503, 'PLACE_SEARCH_UNAVAILABLE');
  }
}

export function createPlaceSearch(
  key: string,
  fetcher: Fetcher = fetch,
  logger: Logger = log,
): PlaceSearch {
  const headers = { 'X-Goog-Api-Key': key };
  return {
    async suggest(query, sessionToken) {
      const answer = await ask(fetcher, logger, 'suggestions', SUGGESTIONS_URL, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'X-Goog-FieldMask': SUGGESTION_FIELDS,
        },
        body: JSON.stringify(suggestionRequest(query, sessionToken)),
      });
      return readSuggestions(answer);
    },
    async details(placeId, sessionToken) {
      const answer = await ask(fetcher, logger, 'details', detailsUrl(placeId, sessionToken), {
        method: 'GET',
        headers: { ...headers, 'X-Goog-FieldMask': DETAIL_FIELDS },
      });
      const place = readDetails(answer, placeId);
      // A place without a position is of no use to a pin.
      if (!place) throw new Fault(404, 'RESOURCE_NOT_FOUND');
      return place;
    },
  };
}

/** What a pasted maps link gave: a position (with the place's name when the link has one), or
 * words to search for. */
export type MapLinkAnswer = {
  position?: { latitude: number; longitude: number };
  name?: string;
  query?: string;
};
/** A short link may lead to another before it leads to a place. */
export const MAX_LINK_HOPS = 4;

/**
 * Reads a pasted maps link (map-link-rules.mts). A short link is asked where it redirects, and
 * only that: the answer's body is never read, and the next address is followed only if it is
 * again a maps link this server knows. 422 when the link names no place.
 */
export async function resolveMapLink(
  text: string,
  fetcher: Fetcher = fetch,
  logger: Logger = log,
): Promise<MapLinkAnswer> {
  let reading = readMapLink(text);
  for (let hop = 0; reading?.kind === 'follow'; hop++) {
    if (hop === MAX_LINK_HOPS) throw new Fault(422, 'VALIDATION_FAILED');
    let response: Response;
    try {
      response = await fetcher(reading.url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
      });
    } catch {
      logger.warn('place_search', { step: 'link', outcome: 'unreachable' });
      throw new Fault(503, 'PLACE_SEARCH_UNAVAILABLE');
    }
    const next = response.headers.get('location');
    await response.body?.cancel().catch(() => undefined);
    if (response.status < 300 || response.status >= 400 || !next)
      throw new Fault(422, 'VALIDATION_FAILED');
    let target: string;
    try {
      target = new URL(next, reading.url).href;
    } catch {
      throw new Fault(422, 'VALIDATION_FAILED');
    }
    reading = readMapLink(target);
  }
  if (!reading) throw new Fault(422, 'VALIDATION_FAILED');
  if (reading.kind === 'query') return { query: reading.query };
  return {
    position: { latitude: reading.latitude, longitude: reading.longitude },
    ...(reading.name ? { name: reading.name } : {}),
  };
}
