// Place search for the place picker (REST 2.27.0). Three requests, all for active members of
// the care circle named in the path:
//   GET  /groups/{groupId}/place-search/status        is search switched on here, and the map?
//   POST /groups/{groupId}/place-search/suggestions   places that match what was typed
//   POST /groups/{groupId}/place-search/details       one chosen place: address and position
// The two searches are POSTs so that what a person types, and the place they choose, travel in
// the body and never in an address that a proxy or a hosting log would keep.
//
// Nothing is stored and nothing is logged about what was searched. Each person has a limit per
// minute and per day, so one account cannot use up the Google allowance.
import type { Request, Router } from 'express';
import { createRateLimit } from './client-log.mts';
import { input, output } from './contracts.mts';
import type { PlaceSearch } from './place-search.mts';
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

export function mountPlaceSearch(
  api: Router,
  member: PlaceSearcher,
  search: PlaceSearch | null,
  limits: PlaceLimits = placeLimits(),
  /** Whether the picker's map frame is available (place-frame.mts). */
  map = false,
) {
  /** The steps every search shares; returns the service once the caller may use it. */
  async function allowed(req: Request, path: string): Promise<PlaceSearch> {
    const user = await member(req);
    input(CONTRACT + path, 'post', req.body);
    ensure(search, 503, 'PLACE_SEARCH_UNAVAILABLE');
    // Both windows count every call, so a call refused by one still counts in the other.
    const minute = limits.minute(user),
      day = limits.day(user);
    ensure(minute && day, 429, 'RATE_LIMITED');
    return search;
  }
  api.get(BASE + '/status', async (req, res) => {
    await member(req);
    res.json(output('PlaceSearchStatus', { enabled: search !== null, map }));
  });
  api.post(BASE + '/suggestions', async (req, res) => {
    const service = await allowed(req, '/suggestions'),
      body = req.body as SuggestionsBody,
      query = cleanQuery(body.query);
    ensure(query, 422, 'VALIDATION_FAILED');
    res.json(
      output('PlaceSuggestions', { suggestions: await service.suggest(query, body.sessionToken) }),
    );
  });
  api.post(BASE + '/details', async (req, res) => {
    const service = await allowed(req, '/details'),
      body = req.body as DetailsBody;
    res.json(output('PlaceDetails', await service.details(body.placeId, body.sessionToken)));
  });
}
