// What the place picker can use on this deployment, told to the screen with every care circle
// so that it asks nothing extra: `search` when the server has its key for Google's Places API
// (place-search.mts), `map` when the map's page is served (place-frame.mts). Without either the
// screen takes a place as typed text, as before.
import { browserKey } from './place-frame.mts';
import { serverKey } from './place-search.mts';

export type PlaceFeatures = { search: boolean; map: boolean };

export const placeFeatures = (env: NodeJS.ProcessEnv = process.env): PlaceFeatures => ({
  search: serverKey(env) !== null,
  map: browserKey(env) !== null,
});
