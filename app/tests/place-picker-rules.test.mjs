import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUse,
  chosenPlace,
  frameMessage,
  hospitalPlaceBody,
  isMapLink,
  locationProblem,
  pinFields,
  pinLine,
  savedPick,
  searchProblem,
  searchText,
  showMessage,
  withMovedPin,
  withOwnPosition,
} from '../src/place-picker-rules.mts';

const at = { latitude: 20.0122, longitude: 73.81604 };

test('the search box takes words to search for, or a pasted link', () => {
  assert.equal(isMapLink(' https://maps.app.goo.gl/AbC123 '), true);
  assert.equal(isMapLink('http://maps.google.com/?q=20,73'), true);
  assert.equal(isMapLink('Apollo Hospital'), false);
  assert.equal(isMapLink('https://maps.google.com and more'), false);
  assert.equal(searchText('  Apollo   Hospital '), 'Apollo Hospital');
  assert.equal(searchText('ab'), null);
  assert.equal(searchText('   '), null);
  // A link is never sent as words to search for.
  assert.equal(searchText('https://maps.app.goo.gl/AbC123'), null);
  assert.equal(searchText('a'.repeat(300)).length, 120);
});

test('only the four known messages are read from the map frame', () => {
  for (const type of ['loaded', 'ready', 'failed'])
    assert.deepEqual(frameMessage({ ovi: 'place-frame', type, extra: '<script>' }), { type });
  assert.deepEqual(frameMessage({ ovi: 'place-frame', type: 'moved', ...at, html: 'x' }), {
    type: 'moved',
    ...at,
  });
  for (const junk of [
    null,
    'moved',
    [],
    { type: 'moved', ...at },
    { ovi: 'other', type: 'ready' },
    { ovi: 'place-frame', type: 'navigate', url: 'https://evil.example' },
    { ovi: 'place-frame', type: 'moved', latitude: '20', longitude: 73 },
    { ovi: 'place-frame', type: 'moved', latitude: 91, longitude: 73 },
    { ovi: 'place-frame', type: 'moved', latitude: Number.NaN, longitude: 73 },
    { ovi: 'place-frame', type: 'moved', latitude: 20 },
  ])
    assert.equal(frameMessage(junk), null);
  assert.deepEqual(showMessage(at), { ovi: 'place-frame', type: 'show', ...at, zoom: 17 });
  assert.equal(showMessage(at, 12).zoom, 12);
});

test('a chosen suggestion is a place with the pin where Google has it', () => {
  const place = chosenPlace(
    { placeId: 'ChIJold', name: 'Apollo Hospitals' },
    { placeId: 'ChIJnew', address: 'Nashik 422003', ...at },
  );
  assert.deepEqual(place, {
    name: 'Apollo Hospitals',
    address: 'Nashik 422003',
    placeId: 'ChIJnew',
    pin: { ...at, source: 'GOOGLE' },
  });
  assert.equal(chosenPlace({ placeId: 'a', name: 'Lab' }, { placeId: 'a', ...at }).address, '');
  assert.equal(pinLine(place.pin), 'Pin where Google Maps has the place');
});

test('a moved pin is the person’s own and the place stays the same place', () => {
  const place = {
    name: 'Apollo Hospitals',
    address: 'Nashik',
    placeId: 'ChIJ1',
    pin: { ...at, source: 'GOOGLE' },
  };
  const moved = withMovedPin(place, 20.0125, 73.8163);
  assert.deepEqual(moved, {
    ...place,
    pin: { latitude: 20.0125, longitude: 73.8163, source: 'PERSON' },
  });
  assert.equal(pinLine(moved.pin), 'Pin placed by you');
  // With no place chosen, a move alone makes a pin.
  assert.deepEqual(withMovedPin({ name: '', address: '' }, 1, 2).pin, {
    latitude: 1,
    longitude: 2,
    source: 'PERSON',
  });
  assert.equal(pinLine(undefined), 'No pin yet');
});

test('a position from a link or the device drops an earlier place id', () => {
  const chosen = {
    name: 'Apollo Hospitals',
    address: 'Nashik',
    placeId: 'ChIJ1',
    pin: { ...at, source: 'GOOGLE' },
  };
  const there = { latitude: 18.52, longitude: 73.85 };
  // A link that names its place replaces the words of the suggestion chosen before it.
  assert.deepEqual(withOwnPosition(chosen, there, 'Ruby Hall'), {
    name: 'Ruby Hall',
    address: '',
    pin: { ...there, source: 'PERSON' },
  });
  // A link without a name, and the device's position, change no words.
  assert.deepEqual(withOwnPosition(chosen, there), {
    name: 'Apollo Hospitals',
    address: 'Nashik',
    pin: { ...there, source: 'PERSON' },
  });
  // Words the person typed (no place id) are never replaced; an empty name is filled.
  assert.equal(
    withOwnPosition({ name: 'Dr Mehta clinic', address: 'Camp Road' }, at, 'Ruby Hall').name,
    'Dr Mehta clinic',
  );
  assert.equal(withOwnPosition({ name: '  ', address: '' }, at, 'Ruby Hall').name, 'Ruby Hall');
  assert.equal(withOwnPosition({ name: '', address: '' }, at).name, '');
});

test('the hospital’s place is sent with its address and pin, or as null when it has neither', () => {
  const google = { ...at, source: 'GOOGLE' };
  assert.deepEqual(hospitalPlaceBody({ placeId: 'ChIJ1', pin: google }, ' Nashik '), {
    address: 'Nashik',
    placeId: 'ChIJ1',
    pin: google,
  });
  assert.deepEqual(hospitalPlaceBody({}, 'Nashik'), { address: 'Nashik' });
  assert.deepEqual(hospitalPlaceBody({ pin: { ...at, source: 'PERSON' } }, ''), {
    pin: { ...at, source: 'PERSON' },
  });
  assert.equal(hospitalPlaceBody({}, '  '), null);
  // A place id without a pin is not sent on its own.
  assert.equal(hospitalPlaceBody({ placeId: 'ChIJ1' }, ''), null);
});

test('there is something to use once there is a pin or a name', () => {
  assert.equal(canUse({ name: '', address: '' }), false);
  assert.equal(canUse({ name: '  ', address: 'Nashik' }), false);
  assert.equal(canUse({ name: 'Home', address: '' }), true);
  assert.equal(canUse({ name: '', address: '', pin: { ...at, source: 'PERSON' } }), true);
});

test('a failure is told in words that say what still works', () => {
  const failed = (status) => Object.assign(new Error('x'), { status });
  assert.match(searchProblem(failed(429), 'search'), /Wait a minute/);
  assert.match(searchProblem(failed(422), 'link'), /does not name a place/);
  assert.match(searchProblem(failed(404), 'place'), /no position on the map/);
  for (const error of [failed(503), failed(500), new Error('offline'), undefined, { status: 503 }])
    assert.match(searchProblem(error, 'search'), /not available right now/);
  // A 422 on a search is not a link problem.
  assert.match(searchProblem(failed(422), 'search'), /not available right now/);
  assert.match(locationProblem(1), /did not share where it is/);
  assert.match(locationProblem(2), /could not tell where it is/);
  assert.match(locationProblem(undefined), /could not tell where it is/);
});

test('a form sends the pin in place of a pasted link, and the link when there is no pin', () => {
  const google = { ...at, source: 'GOOGLE' };
  assert.deepEqual(pinFields({ placeId: 'ChIJ1', pin: google }, 'https://maps.app.goo.gl/x'), {
    placeId: 'ChIJ1',
    pin: google,
  });
  assert.deepEqual(pinFields({ pin: { ...at, source: 'PERSON' } }, ''), {
    pin: { ...at, source: 'PERSON' },
  });
  assert.deepEqual(pinFields({}, ' https://maps.app.goo.gl/x '), {
    mapUrl: 'https://maps.app.goo.gl/x',
  });
  assert.deepEqual(pinFields({ placeId: 'ChIJ1' }, ''), {});
  // What the server added to a saved pin (when it was set) is not sent back.
  assert.deepEqual(
    savedPick({ placeId: 'ChIJ1', pin: { ...google, setAt: '2027-01-01T00:00:00.000Z' } }),
    { placeId: 'ChIJ1', pin: google },
  );
  assert.deepEqual(savedPick({ placeId: 'ChIJ1' }), {});
  assert.deepEqual(savedPick(undefined), {});
});
