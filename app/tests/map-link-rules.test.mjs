import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LINK, readMapLink } from '../server/map-link-rules.mts';

const at = (latitude, longitude, name) => ({
  kind: 'position',
  latitude,
  longitude,
  ...(name ? { name } : {}),
});

test('a Google Maps place link gives the place itself, not the middle of the view', () => {
  assert.deepEqual(
    readMapLink(
      'https://www.google.com/maps/place/Apollo+Hospitals/@20.0135,73.8142,17z/data=!3m1!4b1!4m6!3m5!1s0x3bddeb:0x5b!8m2!3d20.0121955!4d73.8160368!16s%2Fg%2F1td?entry=ttu',
    ),
    at(20.0121955, 73.8160368, 'Apollo Hospitals'),
  );
  // Without the place's own position, the view's.
  assert.deepEqual(
    readMapLink('https://www.google.co.in/maps/place/Dr.+Mehta%27s+Clinic/@19.9975,73.7898,15z'),
    at(19.9975, 73.7898, "Dr. Mehta's Clinic"),
  );
  assert.deepEqual(
    readMapLink('https://www.google.com/maps/@-33.8688,151.2093,12z'),
    at(-33.8688, 151.2093),
  );
  // A dropped pin has its position where a name would be.
  assert.deepEqual(
    readMapLink('https://www.google.com/maps/place/20.0122,73.81604'),
    at(20.0122, 73.81604),
  );
});

test('Google links that carry a position or words in their query are read too', () => {
  assert.deepEqual(
    readMapLink('https://maps.google.com/?q=20.0122,73.81604'),
    at(20.0122, 73.81604),
  );
  assert.deepEqual(
    readMapLink('https://www.google.com/maps/search/?api=1&query=20.0122%2C73.81604'),
    at(20.0122, 73.81604),
  );
  assert.deepEqual(
    readMapLink('https://www.google.com/maps/dir/?api=1&destination=20.0122,73.81604'),
    at(20.0122, 73.81604),
  );
  assert.deepEqual(
    readMapLink('http://maps.google.com/maps?ll=20.0122,73.81604&z=16'),
    at(20.0122, 73.81604),
  );
  // Words are a search, not a position.
  assert.deepEqual(
    readMapLink('https://maps.google.com/?q=Apollo+Hospitals+Nashik&ftid=0x3b:0x5'),
    {
      kind: 'query',
      query: 'Apollo Hospitals Nashik',
    },
  );
  assert.deepEqual(readMapLink('https://www.google.com/maps/place/Apollo+Hospitals/'), {
    kind: 'query',
    query: 'Apollo Hospitals',
  });
  assert.equal(readMapLink('https://www.google.com/maps'), null);
});

test('Apple Maps links are read for their position, else for their words', () => {
  assert.deepEqual(
    readMapLink('https://maps.apple.com/?ll=20.0122,73.81604&q=Apollo%20Hospitals'),
    at(20.0122, 73.81604, 'Apollo Hospitals'),
  );
  assert.deepEqual(
    readMapLink('https://maps.apple.com/place?coordinate=20.0122,73.81604&name=Home'),
    at(20.0122, 73.81604, 'Home'),
  );
  assert.deepEqual(
    readMapLink('https://maps.apple.com/?q=20.0122,73.81604'),
    at(20.0122, 73.81604),
  );
  assert.deepEqual(readMapLink('https://maps.apple.com/?address=MG%20Road,%20Nashik'), {
    kind: 'query',
    query: 'MG Road, Nashik',
  });
  assert.equal(readMapLink('https://maps.apple.com/'), null);
});

test('only the two short-link hosts are ever followed, and only as https', () => {
  assert.deepEqual(readMapLink(' https://maps.app.goo.gl/AbC123xyz?g_st=ic '), {
    kind: 'follow',
    url: 'https://maps.app.goo.gl/AbC123xyz?g_st=ic',
  });
  assert.deepEqual(readMapLink('http://goo.gl/maps/AbC123'), {
    kind: 'follow',
    url: 'https://goo.gl/maps/AbC123',
  });
  // goo.gl is a general shortener: anything but its maps links is not followed.
  assert.equal(readMapLink('https://goo.gl/AbC123'), null);
  assert.equal(readMapLink('https://maps.app.goo.gl/'), null);
});

test('anything else is not a maps link: other hosts, look-alikes, odd ports, other schemes', () => {
  for (const link of [
    'https://example.com/maps/place/Apollo/@20.01,73.81,17z',
    'https://maps.google.com.evil.example/?q=20,73',
    'https://www.google.com.evil.example/maps/@20,73,1z',
    'https://notgoogle.com/maps/@20,73,1z',
    'https://www.google.com/search?q=20,73',
    'https://user:pass@maps.google.com/?q=20,73',
    'https://maps.google.com:8443/?q=20,73',
    'https://169.254.169.254/latest/meta-data',
    'http://localhost:8080/maps/@20,73,1z',
    'javascript:alert(1)',
    'geo:20.01,73.81',
    'Apollo Hospital Nashik',
    '',
    'https://maps.google.com/?q=' + 'a'.repeat(MAX_LINK),
  ])
    assert.equal(readMapLink(link), null, link);
  for (const value of [undefined, null, 42, {}]) assert.equal(readMapLink(value), null);
});

test('a position off the globe is not a position, and words are cleaned', () => {
  assert.equal(readMapLink('https://www.google.com/maps/@120.5,73.8,12z'), null);
  assert.deepEqual(readMapLink('https://maps.google.com/?q=95,200'), {
    kind: 'query',
    query: '95,200',
  });
  const long = readMapLink('https://maps.google.com/?q=' + 'n'.repeat(500));
  assert.equal(long.query.length, 200);
  assert.deepEqual(readMapLink('https://maps.google.com/?q=%20Apollo%0A%20Hospitals%20'), {
    kind: 'query',
    query: 'Apollo Hospitals',
  });
  // A broken escape in the path is not a name.
  assert.deepEqual(
    readMapLink('https://www.google.com/maps/place/%E0%A4%A/@20.01,73.81,17z'),
    at(20.01, 73.81),
  );
});
