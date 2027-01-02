import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_PLACE_LENGTH,
  directionsUrl,
  isAppleDevice,
  keptPlace,
  pinDirectionsUrl,
  placeLink,
} from '../src/map-links.mts';

const agents = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  // An iPad asking for desktop sites, and a Mac: both call themselves Macintosh.
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
};

test('Apple devices are recognised from the user-agent text; nothing else is', () => {
  for (const name of ['iphone', 'ipad', 'mac', 'macChrome'])
    assert.equal(isAppleDevice(agents[name]), true, name);
  // "AppleWebKit" and "like Mac OS X" in other browsers' text must not count.
  for (const name of ['android', 'windows', 'linux'])
    assert.equal(isAppleDevice(agents[name]), false, name);
  assert.equal(isAppleDevice(''), false);
});

test('directions: Apple Maps on Apple devices, Google Maps elsewhere', () => {
  assert.equal(
    directionsUrl('Ruby Hall Clinic, Pune', true),
    'https://maps.apple.com/?daddr=Ruby%20Hall%20Clinic%2C%20Pune',
  );
  assert.equal(
    directionsUrl('Ruby Hall Clinic, Pune', false),
    'https://www.google.com/maps/dir/?api=1&destination=Ruby%20Hall%20Clinic%2C%20Pune',
  );
});

test('directions: the place is sent as one clean piece of text', () => {
  // Characters that would otherwise start a new parameter or break the link.
  const url = directionsUrl('  Dr. Rao & Sons #2,\n  M.G. Road?  ', false);
  assert.equal(
    url,
    'https://www.google.com/maps/dir/?api=1&destination=Dr.%20Rao%20%26%20Sons%20%232%2C%20M.G.%20Road%3F',
  );
  assert.equal(new URL(url).searchParams.get('destination'), 'Dr. Rao & Sons #2, M.G. Road?');
  assert.equal(new URL(url).searchParams.get('api'), '1');
  // Devanagari survives the round trip.
  const hindi = directionsUrl('सह्याद्री हॉस्पिटल', true);
  assert.equal(new URL(hindi).searchParams.get('daddr'), 'सह्याद्री हॉस्पिटल');
});

test('directions: nothing to go to gives no link, and long text is cut', () => {
  assert.equal(directionsUrl('', false), null);
  assert.equal(directionsUrl('   \n ', true), null);
  const long = directionsUrl('a'.repeat(5000), false);
  assert.equal(new URL(long).searchParams.get('destination').length, MAX_PLACE_LENGTH);
  assert.ok(long.length < 2048);
  // A cut that lands on a space leaves no trailing space behind.
  const spaced = directionsUrl('b'.repeat(MAX_PLACE_LENGTH - 1) + ' ccc', false);
  assert.equal(new URL(spaced).searchParams.get('destination'), 'b'.repeat(MAX_PLACE_LENGTH - 1));
});

test('placeLink: a pasted https link opens exactly as pasted, on any device', () => {
  const place = {
    facilityName: 'Ruby Hall Clinic',
    address: 'Sassoon Road, Pune',
    mapUrl: ' https://maps.app.goo.gl/AbC123?g_st=ic ',
  };
  for (const apple of [true, false])
    assert.deepEqual(placeLink(place, apple), {
      href: 'https://maps.app.goo.gl/AbC123?g_st=ic',
      kind: 'pasted',
    });
});

test('placeLink: without a usable pasted link, directions go to the name and address', () => {
  const place = { facilityName: 'Ruby Hall Clinic', address: 'Sassoon Road, Pune' };
  assert.deepEqual(placeLink(place, false), {
    href: 'https://www.google.com/maps/dir/?api=1&destination=Ruby%20Hall%20Clinic%2C%20Sassoon%20Road%2C%20Pune',
    kind: 'directions',
  });
  assert.deepEqual(placeLink(place, true), {
    href: 'https://maps.apple.com/?daddr=Ruby%20Hall%20Clinic%2C%20Sassoon%20Road%2C%20Pune',
    kind: 'directions',
  });
  // The name alone is enough.
  assert.equal(
    placeLink({ facilityName: 'City Lab' }, false).href,
    'https://www.google.com/maps/dir/?api=1&destination=City%20Lab',
  );
  // A saved link that is not https, or not a link at all, is never opened.
  for (const mapUrl of ['http://maps.example/x', 'javascript:alert(1)', 'not a link', 'ftp://x/y'])
    assert.equal(placeLink({ ...place, mapUrl }, false).kind, 'directions', mapUrl);
});

test('placeLink: nothing to go to gives no link', () => {
  assert.equal(placeLink({ facilityName: '  ' }, false), null);
  assert.equal(placeLink({ facilityName: '', address: '' }, true), null);
});

test('placeLink: a place with a pin is sent to the pin, with its place id for Google Maps', () => {
  const pin = { latitude: 20.0122, longitude: 73.81604 };
  const place = { facilityName: 'Apollo Hospitals', address: 'Nashik', placeId: 'ChIJ_abc-1', pin };
  const google = placeLink(place, false);
  assert.equal(google.kind, 'pin');
  assert.equal(
    google.href,
    'https://www.google.com/maps/dir/?api=1&destination=20.0122%2C73.81604&destination_place_id=ChIJ_abc-1',
  );
  assert.equal(new URL(google.href).searchParams.get('destination'), '20.0122,73.81604');
  assert.deepEqual(placeLink(place, true), {
    href: 'https://maps.apple.com/?daddr=20.0122%2C73.81604',
    kind: 'pin',
  });
  // A pin the person placed by hand has no place id.
  assert.equal(
    placeLink({ facilityName: 'Home', pin }, false).href,
    'https://www.google.com/maps/dir/?api=1&destination=20.0122%2C73.81604',
  );
  // A pasted link still wins over the pin.
  assert.equal(placeLink({ ...place, mapUrl: 'https://maps.app.goo.gl/x' }, false).kind, 'pasted');
  // Southern and western positions keep their signs.
  assert.equal(
    pinDirectionsUrl({ latitude: -33.8688, longitude: -70.5 }, true),
    'https://maps.apple.com/?daddr=-33.8688%2C-70.5',
  );
});

test('placeLink: a place id without a pin goes by name, and Google Maps is told the place', () => {
  const place = { facilityName: 'Apollo Hospitals', address: 'Nashik', placeId: 'ChIJ_abc-1' };
  assert.deepEqual(placeLink(place, false), {
    href: 'https://www.google.com/maps/dir/?api=1&destination=Apollo%20Hospitals%2C%20Nashik&destination_place_id=ChIJ_abc-1',
    kind: 'directions',
  });
  assert.deepEqual(placeLink(place, true), {
    href: 'https://maps.apple.com/?daddr=Apollo%20Hospitals%2C%20Nashik',
    kind: 'directions',
  });
});

test('placeLink: a pin off the globe or a malformed place id is never put into a link', () => {
  const place = { facilityName: 'City Lab', placeId: 'x&y=z' };
  assert.equal(
    placeLink(place, false).href,
    'https://www.google.com/maps/dir/?api=1&destination=City%20Lab',
  );
  for (const pin of [
    { latitude: 91, longitude: 10 },
    { latitude: 10, longitude: 181 },
    { latitude: Number.NaN, longitude: 10 },
    { latitude: Infinity, longitude: 10 },
  ]) {
    assert.equal(pinDirectionsUrl(pin, false), null);
    assert.equal(placeLink({ facilityName: 'City Lab', pin }, false).kind, 'directions');
  }
  assert.equal(
    pinDirectionsUrl({ latitude: 20, longitude: 73 }, false, 'bad id'),
    'https://www.google.com/maps/dir/?api=1&destination=20%2C73',
  );
});

test('keptPlace: a pin stays with a place only while its name and address are unchanged', () => {
  const pin = {
    latitude: 20.0122,
    longitude: 73.81604,
    source: 'GOOGLE',
    setAt: '2027-01-02T10:00:00Z',
  };
  const saved = { name: 'Apollo Hospitals', address: 'Nashik', placeId: 'ChIJ1', pin };
  // Sent back without the server's own stamp.
  assert.deepEqual(keptPlace(saved, ' Apollo Hospitals ', 'Nashik'), {
    placeId: 'ChIJ1',
    pin: { latitude: 20.0122, longitude: 73.81604, source: 'GOOGLE' },
  });
  assert.deepEqual(keptPlace(saved, 'Apollo Clinic', 'Nashik'), {});
  assert.deepEqual(keptPlace(saved, 'Apollo Hospitals', 'Pune'), {});
  assert.deepEqual(keptPlace(saved, 'Apollo Hospitals', ''), {});
  // A place saved without an address matches an empty address field.
  assert.deepEqual(keptPlace({ name: 'Home', pin: { ...pin, source: 'PERSON' } }, 'Home', ''), {
    pin: { latitude: 20.0122, longitude: 73.81604, source: 'PERSON' },
  });
  assert.deepEqual(keptPlace({ name: 'City Lab' }, 'City Lab', ''), {});
  for (const none of [null, undefined]) assert.deepEqual(keptPlace(none, 'City Lab', ''), {});
});
