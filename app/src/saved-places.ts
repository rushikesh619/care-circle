// The requests for a care circle's saved places (server/saved-places.mts). Every member may
// read the list; administrators and family members add to it, change a place and remove one.
// Each write carries a key, so sending it again after no answer does not do it twice.
import type { SavedPlace, SavedPlaceInput, SavedPlaceList } from './api-types';
import { parseResponse, type ApiRequest } from './api-response';

export async function loadSavedPlaces(
  request: ApiRequest,
  groupId: string,
): Promise<SavedPlaceList> {
  return parseResponse('SavedPlaceList', await request('/groups/' + groupId + '/saved-places'));
}

const write = (key: string, body?: SavedPlaceInput, version?: number): RequestInit => ({
  headers: {
    'Idempotency-Key': key,
    ...(version !== undefined ? { 'If-Match': '"' + version + '"' } : {}),
  },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

export async function addSavedPlace(
  request: ApiRequest,
  groupId: string,
  body: SavedPlaceInput,
  key: string,
): Promise<SavedPlace> {
  return parseResponse(
    'SavedPlace',
    await request('/groups/' + groupId + '/saved-places', { method: 'POST', ...write(key, body) }),
  );
}

/** The whole place is given again: a part that is left out is removed. */
export async function changeSavedPlace(
  request: ApiRequest,
  place: Pick<SavedPlace, 'id' | 'version'>,
  body: SavedPlaceInput,
  key: string,
): Promise<SavedPlace> {
  return parseResponse(
    'SavedPlace',
    await request('/saved-places/' + place.id, {
      method: 'PATCH',
      ...write(key, body, place.version),
    }),
  );
}

export async function removeSavedPlace(
  request: ApiRequest,
  place: Pick<SavedPlace, 'id' | 'version'>,
  key: string,
): Promise<void> {
  await request('/saved-places/' + place.id + '/remove', {
    method: 'POST',
    ...write(key, undefined, place.version),
  });
}
