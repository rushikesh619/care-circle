import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GOOGLE_PIN_DAYS,
  GOOGLE_PIN_REFRESH_DAYS,
  googlePin,
  googlePinAge,
  hospitalPlaceInput,
  pinInput,
  placeInput,
  savedPlaceInput,
  servedPin,
  servedPlace,
  withServedHospital,
} from '../server/place-rules.mts';

const DAY = 86_400_000;
const now = new Date('2027-01-02T10:00:00Z');
const ago = (days) => new Date(+now - days * DAY);
const refused = (status, code) => (error) => error.status === status && error.code === code;
const at = { latitude: 20.0122, longitude: 73.81604 };

test('the server says when a pin was set, and a pin is stored to six decimals', () => {
  assert.deepEqual(
    pinInput({ latitude: 20.01220049, longitude: 73.81604051, source: 'PERSON' }, undefined, now),
    { latitude: 20.0122, longitude: 73.816041, source: 'PERSON', setAt: now },
  );
  // A moment sent with the request is not taken.
  assert.deepEqual(
    pinInput({ ...at, source: 'GOOGLE', setAt: '2030-01-01T00:00:00Z' }, undefined, now),
    { ...at, source: 'GOOGLE', setAt: now },
  );
});

test('the same pin sent back keeps its moment; a changed one starts again', () => {
  const stored = { ...at, source: 'GOOGLE', setAt: ago(10) };
  assert.equal(+pinInput({ ...at, source: 'GOOGLE' }, stored, now).setAt, +ago(10));
  // Moved, or now the person's own: a new pin.
  assert.equal(+pinInput({ ...at, latitude: 20.02, source: 'GOOGLE' }, stored, now).setAt, +now);
  assert.equal(+pinInput({ ...at, source: 'PERSON' }, stored, now).setAt, +now);
  // A Google pin that has run out is not revived with its old moment: it was asked for anew.
  const old = { ...at, source: 'GOOGLE', setAt: ago(GOOGLE_PIN_DAYS + 1) };
  assert.equal(+pinInput({ ...at, source: 'GOOGLE' }, old, now).setAt, +now);
  // Something stored that is not a pin counts as no pin.
  assert.equal(+pinInput({ ...at, source: 'PERSON' }, { latitude: 'x' }, now).setAt, +now);
});

test('a pin must be a position on the globe from a known source', () => {
  for (const bad of [
    { latitude: 91, longitude: 0, source: 'PERSON' },
    { latitude: 0, longitude: 181, source: 'PERSON' },
    { latitude: Number.NaN, longitude: 0, source: 'PERSON' },
    { latitude: '20', longitude: 73, source: 'PERSON' },
    { ...at, source: 'MAP' },
    { ...at },
  ])
    assert.throws(() => pinInput(bad, undefined, now), refused(422, 'VALIDATION_FAILED'));
  for (const bad of [null, 'here', [20, 73]])
    assert.throws(() => pinInput(bad, undefined, now), refused(400, 'INVALID_REQUEST'));
});

test("a person's pin is served for good, Google's for thirty days", () => {
  const person = { ...at, source: 'PERSON', setAt: ago(4000) };
  assert.deepEqual(servedPin(person, now), person);
  const fresh = { ...at, source: 'GOOGLE', setAt: ago(GOOGLE_PIN_DAYS - 1) };
  assert.deepEqual(servedPin(fresh, now), fresh);
  assert.equal(servedPin({ ...at, source: 'GOOGLE', setAt: ago(GOOGLE_PIN_DAYS) }, now), undefined);
  assert.equal(servedPin({ ...at, source: 'GOOGLE', setAt: ago(400) }, now), undefined);
  for (const broken of [
    undefined,
    null,
    'pin',
    { ...at, source: 'PERSON' },
    { ...at, source: 'PERSON', setAt: 'yesterday' },
    { ...at, source: 'SOMEONE', setAt: now },
    { latitude: 200, longitude: 0, source: 'PERSON', setAt: now },
  ])
    assert.equal(servedPin(broken, now), undefined);
});

test("a pin from Google needs its place id; a person's pin does not", () => {
  assert.deepEqual(placeInput({ pin: { ...at, source: 'PERSON' } }, undefined, now), {
    pin: { ...at, source: 'PERSON', setAt: now },
  });
  assert.deepEqual(
    placeInput({ placeId: 'ChIJ_abc-1', pin: { ...at, source: 'GOOGLE' } }, undefined, now),
    { placeId: 'ChIJ_abc-1', pin: { ...at, source: 'GOOGLE', setAt: now } },
  );
  assert.deepEqual(placeInput({ placeId: 'ChIJ_abc-1' }, undefined, now), {
    placeId: 'ChIJ_abc-1',
  });
  assert.deepEqual(placeInput({ facilityName: 'Clinic' }, undefined, now), {});
  assert.throws(
    () => placeInput({ pin: { ...at, source: 'GOOGLE' } }, undefined, now),
    refused(422, 'VALIDATION_FAILED'),
  );
  for (const placeId of ['', 'a/b', 'a b', 42])
    assert.throws(() => placeInput({ placeId }, undefined, now), refused(422, 'VALIDATION_FAILED'));
  // The stored place's pin is what an unchanged pin is compared with.
  const stored = { placeId: 'ChIJ_abc-1', pin: { ...at, source: 'GOOGLE', setAt: ago(3) } };
  assert.equal(
    +placeInput({ placeId: 'ChIJ_abc-1', pin: { ...at, source: 'GOOGLE' } }, stored, now).pin.setAt,
    +ago(3),
  );
});

test('a place is served with its pin only while the pin may be served', () => {
  const text = { facilityName: 'Apollo', address: 'Nashik', placeId: 'ChIJ1' };
  const live = { ...at, source: 'GOOGLE', setAt: ago(2) };
  assert.deepEqual(servedPlace({ ...text, pin: live }, now), { ...text, pin: live });
  // The place id stays: it may be kept, and it is what a fresh position is asked with.
  assert.deepEqual(servedPlace({ ...text, pin: { ...live, setAt: ago(31) } }, now), text);
  assert.deepEqual(servedPlace(text, now), text);
  const group = {
    name: 'Circle',
    preferredHospitalPlace: { placeId: 'ChIJ1', pin: { ...live, setAt: ago(45) } },
  };
  assert.deepEqual(withServedHospital(group, now), {
    name: 'Circle',
    preferredHospitalPlace: { placeId: 'ChIJ1' },
  });
  for (const plain of [{ name: 'Circle' }, { name: 'Circle', preferredHospitalPlace: null }])
    assert.deepEqual(withServedHospital(plain, now), plain);
});

test("the hospital's place: null clears it, blank parts are dropped, nothing left is null", () => {
  assert.equal(hospitalPlaceInput(null, undefined, now), null);
  assert.equal(hospitalPlaceInput({}, undefined, now), null);
  assert.equal(hospitalPlaceInput({ address: '   ' }, undefined, now), null);
  assert.deepEqual(
    hospitalPlaceInput(
      { address: ' Plot 1,\n Nashik ', placeId: 'ChIJ1', pin: { ...at, source: 'GOOGLE' } },
      undefined,
      now,
    ),
    { address: 'Plot 1, Nashik', placeId: 'ChIJ1', pin: { ...at, source: 'GOOGLE', setAt: now } },
  );
  assert.throws(
    () => hospitalPlaceInput({ address: 'a'.repeat(501) }, undefined, now),
    refused(422, 'VALIDATION_FAILED'),
  );
  assert.throws(
    () => hospitalPlaceInput({ address: 7 }, undefined, now),
    refused(422, 'VALIDATION_FAILED'),
  );
  assert.throws(
    () => hospitalPlaceInput('Apollo', undefined, now),
    refused(400, 'INVALID_REQUEST'),
  );
});

test('a saved place is a name with optional parts; the whole place is given each time', () => {
  assert.deepEqual(savedPlaceInput({ name: '  Dr  Mehta clinic ' }, undefined, now), {
    name: 'Dr Mehta clinic',
  });
  assert.deepEqual(
    savedPlaceInput(
      { name: 'Apollo', address: ' Nashik ', placeId: 'ChIJ1', pin: { ...at, source: 'GOOGLE' } },
      undefined,
      now,
    ),
    {
      name: 'Apollo',
      address: 'Nashik',
      placeId: 'ChIJ1',
      pin: { ...at, source: 'GOOGLE', setAt: now },
    },
  );
  // Saved again with the same pin: the pin keeps its moment.
  const stored = {
    name: 'Apollo',
    placeId: 'ChIJ1',
    pin: { ...at, source: 'GOOGLE', setAt: ago(9) },
  };
  assert.equal(
    +savedPlaceInput(
      { name: 'Apollo Hospitals', placeId: 'ChIJ1', pin: { ...at, source: 'GOOGLE' } },
      stored,
      now,
    ).pin.setAt,
    +ago(9),
  );
  for (const bad of [{}, { name: '   ' }, { name: 7 }, { name: 'n'.repeat(201) }])
    assert.throws(() => savedPlaceInput(bad, undefined, now), refused(422, 'VALIDATION_FAILED'));
  assert.throws(
    () => savedPlaceInput({ name: 'Apollo', pin: { ...at, source: 'GOOGLE' } }, undefined, now),
    refused(422, 'VALIDATION_FAILED'),
  );
});

test('the job looks at a pin from Google five days before its thirty days are over', () => {
  const pin = (days, source = 'GOOGLE') => ({ ...at, source, setAt: ago(days) });
  assert.equal(googlePinAge(pin(GOOGLE_PIN_REFRESH_DAYS - 1), now), null);
  assert.equal(googlePinAge(pin(GOOGLE_PIN_REFRESH_DAYS), now).age, 'due');
  assert.equal(googlePinAge(pin(GOOGLE_PIN_DAYS - 1), now).age, 'due');
  assert.equal(googlePinAge(pin(GOOGLE_PIN_DAYS), now).age, 'expired');
  assert.equal(googlePinAge(pin(400), now).age, 'expired');
  // A person's pin is never the job's business, however old.
  assert.equal(googlePinAge(pin(400, 'PERSON'), now), null);
  for (const broken of [undefined, null, {}, { ...at, source: 'GOOGLE' }])
    assert.equal(googlePinAge(broken, now), null);
  assert.deepEqual(googlePin(20.01219551, 73.8160368, now), {
    latitude: 20.012196,
    longitude: 73.816037,
    source: 'GOOGLE',
    setAt: now,
  });
  assert.equal(googlePin(120, 73, now), null);
});
