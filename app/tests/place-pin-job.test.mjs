import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PINS_PER_PASS,
  PIN_PLACES,
  pinLookup,
  refreshGooglePins,
} from '../server/place-pin-job.mts';
import { Fault } from '../server/rules.mts';

const DAY = 86_400_000;
const now = new Date('2027-03-01T10:00:00Z');
const ago = (days) => new Date(+now - days * DAY);
const pin = (days, source = 'GOOGLE') => ({
  latitude: 20,
  longitude: 73,
  source,
  setAt: ago(days),
});
const fresh = { latitude: 20.01219551, longitude: 73.8160368 };

const get = (row, path) => path.split('.').reduce((value, key) => value?.[key], row);
/** Whether a record matches a filter of the three shapes the job uses. */
function matches(row, filter) {
  return Object.entries(filter).every(([path, wanted]) => {
    const value = get(row, path);
    if (wanted && typeof wanted === 'object' && '$lt' in wanted) return value < wanted.$lt;
    return wanted instanceof Date ? +value === +wanted : value === wanted;
  });
}
/** A stand-in for the database: three collections of plain records, changed in place. */
function store(data) {
  const finds = [];
  return {
    data,
    finds,
    collection: (name) => ({
      find(filter) {
        finds.push({ name, filter });
        const rows = (data[name] ?? []).filter((row) => matches(row, filter));
        return { limit: (count) => ({ toArray: async () => rows.slice(0, count) }) };
      },
      async updateOne(filter, update) {
        const row = (data[name] ?? []).find((candidate) => matches(candidate, filter));
        if (!row) return;
        for (const [path, value] of Object.entries(update.$set ?? {})) {
          const keys = path.split('.'),
            last = keys.pop();
          keys.reduce((at, key) => at[key], row)[last] = value;
        }
        for (const path of Object.keys(update.$unset ?? {})) {
          const keys = path.split('.'),
            last = keys.pop();
          delete keys.reduce((at, key) => at[key], row)[last];
        }
      },
    }),
  };
}
const records = () => ({
  tasks: [
    {
      _id: 't-due',
      groupId: 'g1',
      location: { facilityName: 'Apollo', placeId: 'ChIJ1', pin: pin(26) },
    },
    {
      _id: 't-young',
      groupId: 'g1',
      location: { facilityName: 'Lab', placeId: 'ChIJ2', pin: pin(3) },
    },
    { _id: 't-person', groupId: 'g1', location: { facilityName: 'Home', pin: pin(400, 'PERSON') } },
    { _id: 't-none', groupId: 'g1', title: 'No place' },
  ],
  care_groups: [
    { _id: 'g1', preferredHospitalPlace: { placeId: 'ChIJ3', pin: pin(31) } },
    { _id: 'g2', preferredHospitalPlace: { placeId: 'ChIJgone', pin: pin(27) } },
  ],
  saved_places: [{ _id: 's1', groupId: 'g1', name: 'Clinic', placeId: 'ChIJ4', pin: pin(29) }],
});

test('a pin from Google gets a fresh position before its thirty days are over', async () => {
  const db = store(records());
  const asked = [];
  const result = await refreshGooglePins(
    db,
    async (placeId) => {
      asked.push(placeId);
      return placeId === 'ChIJgone' ? 'gone' : fresh;
    },
    now,
  );
  assert.deepEqual(result, { refreshed: 3, removed: 1, deferred: 0 });
  assert.deepEqual(asked.sort(), ['ChIJ1', 'ChIJ3', 'ChIJ4', 'ChIJgone']);
  const renewed = { latitude: 20.012196, longitude: 73.816037, source: 'GOOGLE', setAt: now };
  assert.deepEqual(db.data.tasks[0].location.pin, renewed);
  assert.deepEqual(db.data.care_groups[0].preferredHospitalPlace.pin, renewed);
  assert.deepEqual(db.data.saved_places[0].pin, renewed);
  // The words and the place id stay as they were.
  assert.equal(db.data.tasks[0].location.facilityName, 'Apollo');
  assert.equal(db.data.saved_places[0].name, 'Clinic');
  // A place Google no longer knows loses its pin and keeps its id.
  assert.deepEqual(db.data.care_groups[1].preferredHospitalPlace, { placeId: 'ChIJgone' });
  // A young pin and a person's pin are not looked at.
  assert.equal(+db.data.tasks[1].location.pin.setAt, +ago(3));
  assert.equal(+db.data.tasks[2].location.pin.setAt, +ago(400));
  // Every kind of place is asked for with a bound.
  assert.deepEqual(
    db.finds.map((find) => find.name),
    PIN_PLACES.map((place) => place.collection),
  );
});

test('without a fresh position a pin stays until its thirty days are over, then goes', async () => {
  for (const lookup of [null, async () => 'unavailable']) {
    const db = store(records());
    assert.deepEqual(await refreshGooglePins(db, lookup, now), {
      refreshed: 0,
      removed: 1,
      deferred: 3,
    });
    // 31 days: removed. 26, 27 and 29 days: left for a later pass.
    assert.deepEqual(db.data.care_groups[0].preferredHospitalPlace, { placeId: 'ChIJ3' });
    assert.equal(+db.data.tasks[0].location.pin.setAt, +ago(26));
    assert.equal(+db.data.care_groups[1].preferredHospitalPlace.pin.setAt, +ago(27));
    assert.equal(+db.data.saved_places[0].pin.setAt, +ago(29));
  }
  // A pin without a usable place id cannot be asked for again.
  const db = store({
    tasks: [{ _id: 't', groupId: 'g1', location: { placeId: 'bad id', pin: pin(40) } }],
  });
  const lookup = async () => assert.fail('nothing to ask with');
  assert.deepEqual(await refreshGooglePins(db, lookup, now), {
    refreshed: 0,
    removed: 1,
    deferred: 0,
  });
  assert.deepEqual(db.data.tasks[0].location, { placeId: 'bad id' });
});

test('an answer off the globe is not stored, a pass is bounded, and a circle can be named', async () => {
  const db = store(records());
  const result = await refreshGooglePins(db, async () => ({ latitude: 200, longitude: 0 }), now);
  assert.deepEqual(result, { refreshed: 0, removed: 4, deferred: 0 });
  assert.equal(db.data.tasks[0].location.pin, undefined);

  const many = store({
    saved_places: Array.from({ length: PINS_PER_PASS + 5 }, (_, i) => ({
      _id: 's' + i,
      groupId: 'g1',
      name: 'Place ' + i,
      placeId: 'ChIJ' + i,
      pin: pin(26),
    })),
  });
  assert.equal((await refreshGooglePins(many, async () => fresh, now)).refreshed, PINS_PER_PASS);
  assert.equal((await refreshGooglePins(many, async () => fresh, now)).refreshed, 5);

  const scoped = store(records());
  assert.deepEqual(await refreshGooglePins(scoped, async () => fresh, now, 'g2'), {
    refreshed: 1,
    removed: 0,
    deferred: 0,
  });
  assert.equal(+scoped.data.tasks[0].location.pin.setAt, +ago(26));
  assert.equal(+scoped.data.care_groups[1].preferredHospitalPlace.pin.setAt, +now);
});

test('a pin set again while Google was being asked is left alone', async () => {
  const db = store(records());
  await refreshGooglePins(
    db,
    async (placeId) => {
      // Someone saves the handover with a new pin in the meantime.
      if (placeId === 'ChIJ1') db.data.tasks[0].location.pin = pin(0, 'PERSON');
      return fresh;
    },
    now,
  );
  assert.equal(db.data.tasks[0].location.pin.source, 'PERSON');
  assert.equal(+db.data.tasks[0].location.pin.setAt, +now);
});

test('the lookup asks the search service without a session and reads its refusals', async () => {
  const asked = [];
  const search = {
    suggest: async () => [],
    async details(placeId, sessionToken) {
      asked.push([placeId, sessionToken]);
      if (placeId === 'ChIJgone') throw new Fault(404, 'RESOURCE_NOT_FOUND');
      if (placeId === 'ChIJdown') throw new Fault(503, 'PLACE_SEARCH_UNAVAILABLE');
      return { placeId, address: 'Nashik', latitude: 20.0122, longitude: 73.81604 };
    },
  };
  const lookup = pinLookup(search);
  assert.deepEqual(await lookup('ChIJ1'), { latitude: 20.0122, longitude: 73.81604 });
  assert.equal(await lookup('ChIJgone'), 'gone');
  assert.equal(await lookup('ChIJdown'), 'unavailable');
  assert.deepEqual(asked[0], ['ChIJ1', undefined]);
});
