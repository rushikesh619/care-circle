// Saved places (build sheet step 29 part 2; REST 2.29.0): the places a care circle goes to
// again and again, kept once and picked from a list. A saved place is a name with, optionally,
// an address, a Google place id and a pin; what may be stored and served of those is decided
// in place-rules.mts, exactly as for a handover's place.
//   GET   /groups/{groupId}/saved-places        every active member
//   POST  /groups/{groupId}/saved-places        administrators and family members
//   PATCH /saved-places/{savedPlaceId}          the whole place again; what is left out is not kept
//   POST  /saved-places/{savedPlaceId}/remove   taken off the list; handovers keep their own copy
// A handover never points at a saved place: the picker copies the place into the handover, so
// renaming or removing a saved place changes nothing that was already planned.
import type { Router } from 'express';
import type { Auth, Scope, Id, RequestContext } from './http-types.mts';
import { idText, isRecord } from './domain-types.mts';
import { oid, type Database } from './db.mts';
import { ensure } from './rules.mts';
import { dto, output } from './contracts.mts';
import { careService, id, manager, type VersionedResource } from './care-service.mts';
import { savedPlaceInput, servedPlace } from './place-rules.mts';

/** The most saved places one answer lists; `truncated` says when a circle has more. */
export const MAX_LISTED_PLACES = 200;

type SavedPlaceRow = VersionedResource & { name: string };

function body(value: unknown): Record<string, unknown> {
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  return value;
}

export function mountSavedPlaces(api: Router, db: Database, auth: Auth, scope: Scope) {
  const { c, opt, event, change, route, read } = careService(api, db, auth, scope);
  const manage = (x: RequestContext) => ensure(manager(x.member), 403, 'INSUFFICIENT_GROUP_ROLE');
  const place = (row: Record<string, unknown>) => dto('SavedPlace', servedPlace(row, new Date()));
  /** Every change to the list is one audit entry and one signal for the circle's devices. */
  const changed = (x: RequestContext, type: string, row: { _id: Id }) =>
    event(
      x,
      type,
      'GROUP',
      { _id: x.g, version: x.group?.version ?? 1 },
      {
        savedPlaceId: idText(row._id),
      },
    );
  const listed = (row: VersionedResource | null): SavedPlaceRow => {
    ensure(row && typeof row.name === 'string' && !row.removedAt, 404, 'RESOURCE_NOT_FOUND');
    return { ...row, name: row.name };
  };

  read('/groups/:groupId/saved-places', async (req, a, s) => {
    const g = oid(req.params.groupId);
    await scope(a, g, s);
    const rows = await c<SavedPlaceRow>('saved_places')
      .find({ groupId: g, removedAt: null }, opt(s))
      .sort({ name: 1, _id: 1 })
      .limit(MAX_LISTED_PLACES + 1)
      .toArray();
    return output('SavedPlaceList', {
      items: rows.slice(0, MAX_LISTED_PLACES).map(place),
      truncated: rows.length > MAX_LISTED_PLACES,
    });
  });

  const common = {
    collection: 'saved_places',
    schema: 'SavedPlace',
    project: place,
    authorize: manage,
  };
  route({
    ...common,
    path: '/groups/:groupId/saved-places',
    contract: '/groups/{groupId}/saved-places',
    operation: 'CREATE_SAVED_PLACE',
    status: 201,
    apply: async (x, _row, payload) => {
      const row = {
        _id: id(),
        groupId: x.g,
        version: 1,
        ...savedPlaceInput(body(payload), undefined, new Date()),
      };
      await c('saved_places').insertOne(row, opt(x.s));
      await changed(x, 'SAVED_PLACE_CREATED', row);
      return row;
    },
  });
  route({
    ...common,
    path: '/saved-places/:savedPlaceId',
    contract: '/saved-places/{savedPlaceId}',
    param: 'savedPlaceId',
    method: 'patch',
    operation: 'EDIT_SAVED_PLACE',
    apply: async (x, row, payload) => {
      const before = listed(row),
        next = savedPlaceInput(body(payload), before, new Date());
      // The whole place is given each time: a part that is left out is removed.
      const dropped: Record<string, ''> = {};
      for (const part of ['address', 'placeId', 'pin'] as const)
        if (next[part] === undefined && before[part] !== undefined) dropped[part] = '';
      const saved = await change(x, 'saved_places', before, next, dropped);
      await changed(x, 'SAVED_PLACE_UPDATED', saved);
      return saved;
    },
  });
  route({
    ...common,
    path: '/saved-places/:savedPlaceId/remove',
    param: 'savedPlaceId',
    body: false,
    operation: 'REMOVE_SAVED_PLACE',
    apply: async (x, row) => {
      const saved = await change(x, 'saved_places', listed(row), { removedAt: new Date() });
      await changed(x, 'SAVED_PLACE_REMOVED', saved);
      return saved;
    },
  });
}
