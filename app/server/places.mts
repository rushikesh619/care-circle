// Place search for the place picker (REST 2.27.0). Three requests, all for active members of
// the care circle named in the path:
//   GET  /groups/{groupId}/place-search/status        is search switched on here, and the map?
//   POST /groups/{groupId}/place-search/suggestions   places that match what was typed
//   POST /groups/{groupId}/place-search/details       one chosen place: address and position
//   POST /groups/{groupId}/place-search/link          the place a pasted maps link names
// The searches are POSTs so that what a person types or pastes, and the place they choose,
// travel in the body and never in an address that a proxy or a hosting log would keep.
//
// Nothing is stored and nothing is logged about what was searched. Each person has a limit per
// minute and per day, so one account cannot use up the Google allowance.
import type { Request, Router } from 'express';
import { createRateLimit } from './client-log.mts';
import { input, output } from './contracts.mts';
import { resolveMapLink, type MapLinkAnswer, type PlaceSearch } from './place-search.mts';
import { cleanQuery } from './place-search-rules.mts';
import { ensure } from './rules.mts';

export const SEARCHES_PER_MINUTE = 40;
export const SEARCHES_PER_DAY = 500;

const BASE = '/groups/:groupId/place-search';
const CONTRACT = '/groups/{groupId}/place-search';

/** Signs the caller in, checks that they belong to the circle in the path, returns their id. */
export type PlaceSearcher = (req: Request) => Promise<string>;

export type PlaceLimits = { minute: (key: string) => boolean; day: (key: string) => boolean };
export const placeLimits = (now: () => number = Date.now): PlaceLimits => ({
  minute: createRateLimit(SEARCHES_PER_MINUTE, 60_000, now),
  day: createRateLimit(SEARCHES_PER_DAY, 24 * 60 * 60_000, now),
});

type SuggestionsBody = { query: string; sessionToken: string };
type DetailsBody = { placeId: string; sessionToken: string };
type LinkBody = { url: string };

export type PlaceSearchOptions = {
  /** The service that asks Google, or null when this deployment has no server key. */
  search: PlaceSearch | null;
  limits?: PlaceLimits;
  /** Whether the picker's map frame is available (place-frame.mts). */
  map?: boolean;
  /** Reads a pasted maps link; it needs no key. */
  link?: (url: string) => Promise<MapLinkAnswer>;
};

export function mountPlaceSearch(
  api: Router,
  member: PlaceSearcher,
  { search, limits = placeLimits(), map = false, link = resolveMapLink }: PlaceSearchOptions,
) {
  /**
   * The steps every search shares: who is asking, the shape of the body, and the person's
   * limits. `google` is false for the one request that needs no key.
   */
  async function allowed(req: Request, path: string, google = true): Promise<void> {
    const user = await member(req);
    input(CONTRACT + path, 'post', req.body);
    ensure(!google || search, 503, 'PLACE_SEARCH_UNAVAILABLE');
    // Both windows count every call, so a call refused by one still counts in the other.
    const minute = limits.minute(user),
      day = limits.day(user);
    ensure(minute && day, 429, 'RATE_LIMITED');
  }
  api.get(BASE + '/status', async (req, res) => {
    await member(req);
    res.json(output('PlaceSearchStatus', { enabled: search !== null, map }));
  });
  api.post(BASE + '/suggestions', async (req, res) => {
    await allowed(req, '/suggestions');
    ensure(search, 503, 'PLACE_SEARCH_UNAVAILABLE');
    const body = req.body as SuggestionsBody,
      query = cleanQuery(body.query);
    ensure(query, 422, 'VALIDATION_FAILED');
    res.json(
      output('PlaceSuggestions', { suggestions: await search.suggest(query, body.sessionToken) }),
    );
  });
  api.post(BASE + '/details', async (req, res) => {
    await allowed(req, '/details');
    ensure(search, 503, 'PLACE_SEARCH_UNAVAILABLE');
    const body = req.body as DetailsBody;
    res.json(output('PlaceDetails', await search.details(body.placeId, body.sessionToken)));
  });
  api.post(BASE + '/link', async (req, res) => {
    await allowed(req, '/link', false);
    res.json(output('PlaceLink', await link((req.body as LinkBody).url)));
  });
}
