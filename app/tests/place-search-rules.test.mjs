import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DETAIL_FIELDS,
  MAX_QUERY,
  PLACE_ID,
  cleanQuery,
  detailsUrl,
  readDetails,
  readSuggestions,
  suggestionRequest,
} from '../server/place-search-rules.mts';

const TOKEN = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';
const prediction = (placeId, main, secondary, whole = main) => ({
  placePrediction: {
    placeId,
    text: { text: whole },
    structuredFormat: {
      mainText: { text: main },
      ...(secondary === undefined ? {} : { secondaryText: { text: secondary } }),
    },
  },
});

test('the search text is sent as one line, and only between 3 and 120 characters', () => {
  assert.equal(cleanQuery('  Apollo   Hospital\tNashik \n'), 'Apollo Hospital Nashik');
  assert.equal(cleanQuery('ab'), null);
  assert.equal(cleanQuery(' a b '), 'a b');
  assert.equal(cleanQuery('   \n  '), null);
  assert.equal(cleanQuery('a'.repeat(MAX_QUERY)), 'a'.repeat(MAX_QUERY));
  assert.equal(cleanQuery('a'.repeat(MAX_QUERY + 1)), null);
  assert.equal(cleanQuery('Dr\u0000 Mehta\u0007'), 'Dr Mehta');
  for (const value of [undefined, null, 42, ['Apollo'], { text: 'Apollo' }])
    assert.equal(cleanQuery(value), null);
});

test('a suggestions request carries the text, the session and a preference for India', () => {
  const body = suggestionRequest('Apollo Hospital', TOKEN);
  assert.equal(body.input, 'Apollo Hospital');
  assert.equal(body.sessionToken, TOKEN);
  assert.equal(body.regionCode, 'in');
  // A preference, not a limit: places elsewhere can still be found.
  assert.equal(Object.hasOwn(body, 'includedRegionCodes'), false);
  assert.equal(Object.hasOwn(body, 'locationRestriction'), false);
  const { low, high } = body.locationBias.rectangle;
  assert.ok(low.latitude < 8 && high.latitude > 35 && low.longitude < 69 && high.longitude > 97);
});

test('a details request names the place and the session, and asks for no paid extras', () => {
  const url = new URL(detailsUrl('ChIJ_abc-123', TOKEN));
  assert.equal(url.origin, 'https://places.googleapis.com');
  assert.equal(url.pathname, '/v1/places/ChIJ_abc-123');
  assert.equal(url.searchParams.get('sessionToken'), TOKEN);
  assert.equal(DETAIL_FIELDS, 'id,formattedAddress,location');
  assert.equal(PLACE_ID.test('ChIJ_abc-123'), true);
  for (const bad of ['', 'a/b', 'a?b', '../x', 'a b', 'a'.repeat(301)])
    assert.equal(PLACE_ID.test(bad), false, bad);
});

test("only well-formed places are taken from Google's suggestions, at most five", () => {
  const answer = {
    suggestions: [
      prediction('ChIJ1', 'Apollo Hospitals', 'Swaminarayan Nagar, Nashik'),
      { queryPrediction: { text: { text: 'apollo hospital near me' } } },
      prediction('bad id!', 'Ignored', 'Nowhere'),
      prediction('ChIJ2', '', undefined, 'Wockhardt Hospital, Nashik'),
      prediction('ChIJ3', '   ', 'No name at all', ''),
      prediction('ChIJ4', 'Six Sigma\nHospital', undefined),
      { placePrediction: 'not an object' },
      null,
      prediction('ChIJ5', 'A', 'B'),
      prediction('ChIJ6', 'C', 'D'),
      prediction('ChIJ7', 'E', 'F'),
    ],
  };
  assert.deepEqual(readSuggestions(answer), [
    { placeId: 'ChIJ1', name: 'Apollo Hospitals', detail: 'Swaminarayan Nagar, Nashik' },
    // No separate name: the whole line is the name, and it is not repeated as a detail.
    { placeId: 'ChIJ2', name: 'Wockhardt Hospital, Nashik' },
    { placeId: 'ChIJ4', name: 'Six Sigma Hospital' },
    { placeId: 'ChIJ5', name: 'A', detail: 'B' },
    { placeId: 'ChIJ6', name: 'C', detail: 'D' },
  ]);
  for (const answerless of [null, 'text', [], {}, { suggestions: 'none' }])
    assert.deepEqual(readSuggestions(answerless), []);
  const long = readSuggestions({
    suggestions: [prediction('ChIJ8', 'n'.repeat(500), 'd'.repeat(500))],
  })[0];
  assert.equal(long.name.length, 200);
  assert.equal(long.detail.length, 300);
});

test('a place is accepted only with a position on the globe', () => {
  const location = { latitude: 20.0122, longitude: 73.81604 };
  assert.deepEqual(
    readDetails(
      { id: 'ChIJnew', formattedAddress: ' Plot 1,\nNashik 422003 ', location },
      'ChIJold',
    ),
    { placeId: 'ChIJnew', address: 'Plot 1, Nashik 422003', ...location },
  );
  // A malformed id in the answer is not passed on; the id that was asked for is kept.
  assert.deepEqual(readDetails({ id: 'bad id', location }, 'ChIJold'), {
    placeId: 'ChIJold',
    ...location,
  });
  for (const bad of [
    null,
    {},
    { location: null },
    { location: { latitude: '20', longitude: 73 } },
    { location: { latitude: 91, longitude: 73 } },
    { location: { latitude: 20, longitude: -181 } },
    { location: { latitude: Number.NaN, longitude: 73 } },
    { location: { latitude: 20 } },
  ])
    assert.equal(readDetails(bad, 'ChIJold'), null);
});
