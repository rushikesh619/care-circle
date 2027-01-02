import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { errorHandler } from '../server/http-errors.mts';
import { createPlaceSearch, resolveMapLink, serverKey } from '../server/place-search.mts';
import { SUGGESTIONS_URL } from '../server/place-search-rules.mts';
import { SEARCHES_PER_MINUTE, mountPlaceSearch, placeLimits } from '../server/places.mts';
import { Fault } from '../server/rules.mts';

const KEY = 'fictional-server-key-for-tests-0123456789';
const TOKEN = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';
const GROUP = '000000000000000000000001';
const USER = '0000000000000000000000aa';
const QUERY = 'Apollo Hospital Nashik';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** A logger that keeps what it is given, so a test can read everything that was logged. */
function recorder() {
  const lines = [];
  const write = (level) => (event, fields) => lines.push({ level, event, ...fields });
  return {
    lines,
    logger: {
      debug: write('debug'),
      info: write('info'),
      warn: write('warn'),
      error: write('error'),
    },
  };
}
const fault = (status, code) => (error) => error.status === status && error.code === code;

test('the server key is used only when it looks like a key', () => {
  assert.equal(serverKey({ GOOGLE_MAPS_SERVER_KEY: ' ' + KEY + '\n' }), KEY);
  assert.equal(serverKey({}), null);
  assert.equal(serverKey({ GOOGLE_MAPS_SERVER_KEY: 'short' }), null);
  assert.equal(serverKey({ GOOGLE_MAPS_SERVER_KEY: KEY + ' with spaces' }), null);
});

test('suggestions are asked from Google with the key in a header and only the needed fields', async () => {
  const calls = [];
  const search = createPlaceSearch(KEY, async (url, init) => {
    calls.push({ url, init });
    return json({
      suggestions: [
        {
          placePrediction: {
            placeId: 'ChIJ1',
            text: { text: 'Apollo Hospitals, Nashik' },
            structuredFormat: {
              mainText: { text: 'Apollo Hospitals' },
              secondaryText: { text: 'Nashik, Maharashtra' },
            },
          },
        },
      ],
    });
  });
  assert.deepEqual(await search.suggest(QUERY, TOKEN), [
    { placeId: 'ChIJ1', name: 'Apollo Hospitals', detail: 'Nashik, Maharashtra' },
  ]);
  const [{ url, init }] = calls;
  assert.equal(url, SUGGESTIONS_URL);
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['X-Goog-Api-Key'], KEY);
  assert.match(init.headers['X-Goog-FieldMask'], /^suggestions\.placePrediction\.placeId,/);
  assert.equal(url.includes(KEY), false);
  assert.ok(init.signal instanceof AbortSignal);
  const body = JSON.parse(init.body);
  assert.equal(body.input, QUERY);
  assert.equal(body.sessionToken, TOKEN);
});

test('a chosen place is asked for by id within the same session', async () => {
  const calls = [];
  const search = createPlaceSearch(KEY, async (url, init) => {
    calls.push({ url, init });
    return json({
      id: 'ChIJ1',
      formattedAddress: 'Plot 1, Nashik 422003',
      location: { latitude: 20.0122, longitude: 73.81604 },
    });
  });
  assert.deepEqual(await search.details('ChIJ1', TOKEN), {
    placeId: 'ChIJ1',
    address: 'Plot 1, Nashik 422003',
    latitude: 20.0122,
    longitude: 73.81604,
  });
  const [{ url, init }] = calls;
  assert.equal(init.method, 'GET');
  assert.equal(init.headers['X-Goog-Api-Key'], KEY);
  assert.equal(init.headers['X-Goog-FieldMask'], 'id,formattedAddress,location');
  assert.equal(new URL(url).pathname, '/v1/places/ChIJ1');
  assert.equal(new URL(url).searchParams.get('sessionToken'), TOKEN);
  assert.equal(url.includes(KEY), false);
  // The background job asks for a position with no person's search behind it.
  await search.details('ChIJ1');
  assert.equal(new URL(calls[1].url).searchParams.has('sessionToken'), false);
  assert.equal(new URL(calls[1].url).pathname, '/v1/places/ChIJ1');
});

test('when Google fails the person is told search is unavailable, and nothing typed is logged', async () => {
  const cases = [
    [async () => json({ error: { status: 'PERMISSION_DENIED' } }, 403), 'refused'],
    [async () => json({ error: {} }, 500), 'refused'],
    [
      async () => {
        throw new TypeError('fetch failed');
      },
      'unreachable',
    ],
    [async () => new Response('<html>', { status: 200 }), 'unreadable'],
  ];
  for (const [fetcher, outcome] of cases) {
    const { lines, logger } = recorder();
    const search = createPlaceSearch(KEY, fetcher, logger);
    await assert.rejects(search.suggest(QUERY, TOKEN), fault(503, 'PLACE_SEARCH_UNAVAILABLE'));
    await assert.rejects(search.details('ChIJ1', TOKEN), fault(503, 'PLACE_SEARCH_UNAVAILABLE'));
    assert.deepEqual(
      lines.map((line) => [line.level, line.event, line.step, line.outcome]),
      [
        ['warn', 'place_search', 'suggestions', outcome],
        ['warn', 'place_search', 'details', outcome],
      ],
    );
    const text = JSON.stringify(lines);
    for (const secret of [QUERY, 'Apollo', 'ChIJ1', TOKEN, KEY])
      assert.equal(text.includes(secret), false, secret);
  }
});

test('a place Google does not know, or has no position for, is not found', async () => {
  for (const answer of [
    () => json({ error: { status: 'NOT_FOUND' } }, 404),
    () => json({ error: { status: 'INVALID_ARGUMENT' } }, 400),
    () => json({ id: 'ChIJ1', formattedAddress: 'Somewhere' }),
  ]) {
    const { lines, logger } = recorder();
    const search = createPlaceSearch(KEY, async () => answer(), logger);
    await assert.rejects(search.details('ChIJ1', TOKEN), fault(404, 'RESOURCE_NOT_FOUND'));
    assert.deepEqual(lines, []);
  }
  // A refused suggestions request is not a missing place.
  const search = createPlaceSearch(KEY, async () => json({}, 400), recorder().logger);
  await assert.rejects(search.suggest(QUERY, TOKEN), fault(503, 'PLACE_SEARCH_UNAVAILABLE'));
});

/** The requests on a test server. `member` stands in for sign-in and the circle check. */
async function withApi({ search, member = async () => USER, limits, map, link }, run) {
  const app = express();
  app.use(express.json({ limit: '32kb', strict: true }));
  const api = express.Router();
  mountPlaceSearch(api, member, { search, limits, map, link });
  app.use('/api/v2', api);
  app.use(errorHandler());
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/v2/groups/' + GROUP;
    await run(async (path, body) => {
      const response = await fetch(base + '/place-search' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, data: await response.json() };
    });
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}
/** A search service that answers from memory and remembers what it was asked. */
function fakeSearch() {
  const asked = [];
  return {
    asked,
    async suggest(query, sessionToken) {
      asked.push(['suggest', query, sessionToken]);
      return [{ placeId: 'ChIJ1', name: 'Apollo Hospitals', detail: 'Nashik' }];
    },
    async details(placeId, sessionToken) {
      asked.push(['details', placeId, sessionToken]);
      if (placeId === 'ChIJgone') throw new Fault(404, 'RESOURCE_NOT_FOUND');
      return { placeId, address: 'Plot 1, Nashik', latitude: 20.0122, longitude: 73.81604 };
    },
  };
}

test('the status says whether search is on, to members only', async () => {
  await withApi({ search: fakeSearch() }, async (call) => {
    assert.deepEqual(await call('/status'), { status: 200, data: { enabled: true, map: false } });
  });
  // Search and the map are switched on separately: each has its own key.
  await withApi({ search: null, map: true }, async (call) => {
    assert.deepEqual(await call('/status'), { status: 200, data: { enabled: false, map: true } });
  });
  await withApi({ search: null }, async (call) => {
    assert.deepEqual(await call('/status'), { status: 200, data: { enabled: false, map: false } });
    const off = await call('/suggestions', { query: QUERY, sessionToken: TOKEN });
    assert.equal(off.status, 503);
    assert.equal(off.data.error.code, 'PLACE_SEARCH_UNAVAILABLE');
  });
  const stranger = async () => {
    throw new Fault(403, 'NOT_GROUP_MEMBER');
  };
  await withApi({ search: fakeSearch(), member: stranger }, async (call) => {
    for (const result of [
      await call('/status'),
      await call('/suggestions', { query: QUERY, sessionToken: TOKEN }),
      await call('/details', { placeId: 'ChIJ1', sessionToken: TOKEN }),
      // Who is asking is settled before the body is looked at.
      await call('/suggestions', { nonsense: true }),
    ]) {
      assert.equal(result.status, 403);
      assert.equal(result.data.error.code, 'NOT_GROUP_MEMBER');
    }
  });
});

test('a search passes on the cleaned text and answers in the contract shape', async () => {
  const search = fakeSearch();
  await withApi({ search }, async (call) => {
    assert.deepEqual(
      await call('/suggestions', { query: '  Apollo   Hospital ', sessionToken: TOKEN }),
      {
        status: 200,
        data: { suggestions: [{ placeId: 'ChIJ1', name: 'Apollo Hospitals', detail: 'Nashik' }] },
      },
    );
    assert.deepEqual(await call('/details', { placeId: 'ChIJ1', sessionToken: TOKEN }), {
      status: 200,
      data: { placeId: 'ChIJ1', address: 'Plot 1, Nashik', latitude: 20.0122, longitude: 73.81604 },
    });
    assert.deepEqual(search.asked, [
      ['suggest', 'Apollo Hospital', TOKEN],
      ['details', 'ChIJ1', TOKEN],
    ]);
    assert.equal(
      (await call('/details', { placeId: 'ChIJgone', sessionToken: TOKEN })).status,
      404,
    );
    for (const [path, body, status] of [
      ['/suggestions', { query: 'ab', sessionToken: TOKEN }, 400],
      ['/suggestions', { query: '  a  ', sessionToken: TOKEN }, 422],
      ['/suggestions', { query: QUERY }, 400],
      ['/suggestions', { query: QUERY, sessionToken: 'not-a-uuid' }, 400],
      ['/suggestions', { query: QUERY, sessionToken: TOKEN, near: 'me' }, 400],
      ['/suggestions', { query: 'a'.repeat(121), sessionToken: TOKEN }, 400],
      ['/details', { placeId: 'a/b', sessionToken: TOKEN }, 400],
      ['/details', { placeId: '', sessionToken: TOKEN }, 400],
      ['/details', { sessionToken: TOKEN }, 400],
    ])
      assert.equal((await call(path, body)).status, status, JSON.stringify(body));
    assert.equal(search.asked.length, 3);
  });
});

test('each person has a limit a minute and a day, counted over both kinds of search', async () => {
  let now = 0;
  const search = fakeSearch();
  await withApi({ search, limits: placeLimits(() => now) }, async (call) => {
    const suggest = () => call('/suggestions', { query: QUERY, sessionToken: TOKEN });
    for (let i = 0; i < SEARCHES_PER_MINUTE - 1; i++) assert.equal((await suggest()).status, 200);
    assert.equal((await call('/details', { placeId: 'ChIJ1', sessionToken: TOKEN })).status, 200);
    const over = await suggest();
    assert.equal(over.status, 429);
    assert.equal(over.data.error.code, 'RATE_LIMITED');
    assert.equal(search.asked.length, SEARCHES_PER_MINUTE);
    // A new minute opens the minute's window again.
    now += 60_000;
    assert.equal((await suggest()).status, 200);
  });
  // Someone else is not held back by that person's searches.
  const limits = placeLimits(() => now);
  for (let i = 0; i <= SEARCHES_PER_MINUTE; i++) limits.minute(USER);
  let who = USER;
  await withApi({ search: fakeSearch(), limits, member: async () => who }, async (call) => {
    const suggest = () => call('/suggestions', { query: QUERY, sessionToken: TOKEN });
    assert.equal((await suggest()).status, 429);
    who = '0000000000000000000000bb';
    assert.equal((await suggest()).status, 200);
  });
});

test('a pasted link is read without a key; a short link is only asked where it leads', async () => {
  const long =
    'https://www.google.com/maps/place/Apollo+Hospitals/@20.0135,73.8142,17z/data=!3d20.0121955!4d73.8160368';
  const none = async () => assert.fail('a long link needs no request');
  assert.deepEqual(await resolveMapLink(long, none), {
    position: { latitude: 20.0121955, longitude: 73.8160368 },
    name: 'Apollo Hospitals',
  });
  assert.deepEqual(await resolveMapLink('https://maps.google.com/?q=Apollo+Hospitals', none), {
    query: 'Apollo Hospitals',
  });
  // A short link: one request that follows nothing by itself and reads no body.
  const calls = [];
  const redirect = (to) => async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status: 302, headers: { Location: to } });
  };
  assert.deepEqual(await resolveMapLink('https://maps.app.goo.gl/AbC123', redirect(long)), {
    position: { latitude: 20.0121955, longitude: 73.8160368 },
    name: 'Apollo Hospitals',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://maps.app.goo.gl/AbC123');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.equal(calls[0].init.method, 'GET');
  // Where it leads must again be a maps link: anything else ends it without another request.
  for (const to of [
    'https://consent.google.com/m?continue=https://www.google.com/maps/@20,73,1z',
    'https://evil.example/maps/@20,73,1z',
    'http://169.254.169.254/latest/meta-data',
    'https://www.google.com/maps',
  ]) {
    calls.length = 0;
    await assert.rejects(
      resolveMapLink('https://maps.app.goo.gl/AbC123', redirect(to)),
      fault(422, 'VALIDATION_FAILED'),
    );
    assert.equal(calls.length, 1, to);
  }
  // No redirect, a chain without end, and what is no maps link at all.
  await assert.rejects(
    resolveMapLink(
      'https://maps.app.goo.gl/AbC123',
      async () => new Response('<html>', { status: 200 }),
    ),
    fault(422, 'VALIDATION_FAILED'),
  );
  calls.length = 0;
  await assert.rejects(
    resolveMapLink('https://maps.app.goo.gl/AbC123', redirect('https://maps.app.goo.gl/AbC123')),
    fault(422, 'VALIDATION_FAILED'),
  );
  assert.equal(calls.length, 4);
  await assert.rejects(
    resolveMapLink('https://example.com/x', none),
    fault(422, 'VALIDATION_FAILED'),
  );
  // The short-link host cannot be reached: said as such, and the link itself is not logged.
  const { lines, logger } = recorder();
  await assert.rejects(
    resolveMapLink(
      'https://maps.app.goo.gl/AbC123',
      async () => {
        throw new TypeError('fetch failed');
      },
      logger,
    ),
    fault(503, 'PLACE_SEARCH_UNAVAILABLE'),
  );
  assert.deepEqual(lines, [
    { level: 'warn', event: 'place_search', step: 'link', outcome: 'unreachable' },
  ]);
});

test('the link request answers members, within their limits, even when search has no key', async () => {
  const asked = [];
  const link = async (url) => {
    asked.push(url);
    if (url.includes('nowhere')) throw new Fault(422, 'VALIDATION_FAILED');
    return { position: { latitude: 20.0122, longitude: 73.81604 }, name: 'Apollo Hospitals' };
  };
  await withApi({ search: null, link }, async (call) => {
    assert.deepEqual(await call('/link', { url: 'https://maps.app.goo.gl/AbC123' }), {
      status: 200,
      data: { position: { latitude: 20.0122, longitude: 73.81604 }, name: 'Apollo Hospitals' },
    });
    assert.equal((await call('/link', { url: 'https://maps.app.goo.gl/nowhere' })).status, 422);
    for (const body of [
      {},
      { url: 'Apollo Hospital' },
      { url: 'ftp://x/y' },
      { url: 'https://a b' },
    ])
      assert.equal((await call('/link', body)).status, 400, JSON.stringify(body));
    assert.equal(asked.length, 2);
  });
  const stranger = async () => {
    throw new Fault(403, 'NOT_GROUP_MEMBER');
  };
  await withApi({ search: null, link, member: stranger }, async (call) => {
    assert.equal((await call('/link', { url: 'https://maps.app.goo.gl/AbC123' })).status, 403);
  });
  let now = 0;
  await withApi({ search: null, link, limits: placeLimits(() => now) }, async (call) => {
    for (let i = 0; i < SEARCHES_PER_MINUTE; i++)
      assert.equal((await call('/link', { url: 'https://maps.app.goo.gl/AbC123' })).status, 200);
    assert.equal((await call('/link', { url: 'https://maps.app.goo.gl/AbC123' })).status, 429);
  });
});
