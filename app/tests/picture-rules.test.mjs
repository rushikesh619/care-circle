import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PICTURE_MAX_BASE64,
  PICTURE_MAX_BYTES,
  cleanJpeg,
  decodeBase64,
  pictureVisible,
  readPicture,
} from '../server/picture-rules.mts';

/** One JPEG segment: marker, two-byte length, payload. */
const segment = (marker, payload = []) => {
  const body = Buffer.from(payload),
    head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
const frame = (width, height, components = 3, marker = 0xc0) => {
  const body = Buffer.alloc(6 + components * 3);
  body[0] = 8;
  body.writeUInt16BE(height, 1);
  body.writeUInt16BE(width, 3);
  body[5] = components;
  return segment(marker, body);
};
const SOI = Buffer.from([0xff, 0xd8]),
  EOI = Buffer.from([0xff, 0xd9]),
  jfif = segment(0xe0, [...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
  exif = segment(0xe1, [...Buffer.from('Exif\0\0GPS 19.99N 73.79E')]),
  profile = segment(0xe2, [...Buffer.from('ICC_PROFILE\0')]),
  comment = segment(0xfe, [...Buffer.from('taken at home')]),
  tables = [segment(0xdb, Array(65).fill(1)), segment(0xc4, Array(20).fill(2))],
  // The scan: its header, then compressed data in which FF is always followed by 00.
  scan = Buffer.concat([
    segment(0xda, [3, 1, 0, 2, 17, 3, 17, 0, 63, 0]),
    Buffer.from([1, 2, 0xff, 0, 3]),
  ]);
const jpeg = (...parts) => Buffer.concat([SOI, ...parts, scan, EOI]);

test('a square JPEG is kept without its camera details, colour profile and comments', () => {
  const plain = jpeg(jfif, ...tables, frame(256, 256)),
    loaded = jpeg(jfif, exif, profile, comment, ...tables, frame(256, 256));
  const checked = cleanJpeg(loaded);
  assert.equal(checked.ok, true);
  assert.equal(checked.side, 256);
  assert.deepEqual(checked.data, plain);
  assert.equal(checked.data.includes('GPS'), false);
  assert.equal(checked.data.includes('taken at home'), false);
  // Already clean: unchanged. Progressive and greyscale pictures are accepted too.
  assert.deepEqual(cleanJpeg(plain).data, plain);
  assert.equal(cleanJpeg(jpeg(...tables, frame(64, 64, 1, 0xc2))).side, 64);
  assert.equal(cleanJpeg(jpeg(segment(0xdd, [0, 8]), ...tables, frame(512, 512))).side, 512);
});

test('what is not a small square JPEG is refused, with the reason', () => {
  const problem = (bytes) => {
    const checked = cleanJpeg(bytes);
    return checked.ok ? null : checked.problem;
  };
  assert.equal(problem(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')), 'NOT_JPEG');
  assert.equal(problem(Buffer.alloc(0)), 'NOT_JPEG');
  // No end marker, a segment running past the end, no frame before the scan, two frames.
  assert.equal(problem(Buffer.concat([SOI, frame(256, 256), scan])), 'NOT_JPEG');
  assert.equal(
    problem(Buffer.concat([SOI, Buffer.from([0xff, 0xe1, 0xff, 0xff]), EOI])),
    'NOT_JPEG',
  );
  assert.equal(problem(jpeg(...tables)), 'NOT_JPEG');
  assert.equal(problem(jpeg(frame(256, 256), frame(256, 256))), 'NOT_JPEG');
  assert.equal(problem(Buffer.concat([SOI, frame(256, 256), EOI])), 'NOT_JPEG');
  assert.equal(problem(jpeg(frame(256, 200))), 'NOT_SQUARE');
  assert.equal(problem(jpeg(frame(63, 63))), 'WRONG_SIZE');
  assert.equal(problem(jpeg(frame(513, 513))), 'WRONG_SIZE');
  // Four colour channels, arithmetic coding and other frame kinds are not guessed at.
  assert.equal(problem(jpeg(frame(256, 256, 4))), 'UNSUPPORTED_JPEG');
  assert.equal(problem(jpeg(frame(256, 256, 3, 0xc9))), 'UNSUPPORTED_JPEG');
  assert.equal(problem(jpeg(segment(0xdc, [0, 1]), frame(256, 256))), 'UNSUPPORTED_JPEG');
  // Too large once cleaned; a large Exif block alone does not count against the picture.
  const big = Buffer.concat([scan, Buffer.alloc(PICTURE_MAX_BYTES, 7)]);
  assert.equal(problem(Buffer.concat([SOI, frame(256, 256), big, EOI])), 'TOO_LARGE');
  const heavy = segment(0xe1, Array(20_000).fill(9));
  assert.equal(cleanJpeg(jpeg(heavy, heavy, heavy, heavy, ...tables, frame(256, 256))).ok, true);
});

test('a request body carries the picture as canonical base64', () => {
  const picture = jpeg(jfif, exif, ...tables, frame(128, 128)),
    text = picture.toString('base64');
  assert.deepEqual(decodeBase64(text), picture);
  const read = readPicture(text);
  assert.equal(read.ok, true);
  assert.equal(read.side, 128);
  for (const bad of [
    '',
    'abc',
    text + '\n',
    text.replace(/\+|\//g, '-'),
    'data:image/jpeg;base64,' + text,
    '====',
    'QQ=A',
  ])
    assert.equal(decodeBase64(bad), null, bad.slice(0, 12));
  assert.deepEqual(readPicture(undefined), { ok: false, problem: 'NOT_BASE64' });
  assert.deepEqual(readPicture({ image: text }), { ok: false, problem: 'NOT_BASE64' });
  assert.deepEqual(readPicture('not base64!'), { ok: false, problem: 'NOT_BASE64' });
  assert.deepEqual(readPicture('A'.repeat(PICTURE_MAX_BASE64 + 4)), {
    ok: false,
    problem: 'TOO_LARGE',
  });
  assert.deepEqual(readPicture(Buffer.from('plain text').toString('base64')), {
    ok: false,
    problem: 'NOT_JPEG',
  });
});

test('a picture is seen by its owner, by fellow members and by the admin of a circle asked to join', () => {
  const base = {
    viewer: 'me',
    owner: 'them',
    memberships: [],
    ownerCircles: new Set(),
    ownerRequests: new Set(),
  };
  assert.equal(pictureVisible({ ...base, owner: 'me' }), true);
  assert.equal(pictureVisible(base), false);
  const family = [{ groupId: 'a', role: 'FAMILY_MEMBER' }],
    admin = [{ groupId: 'a', role: 'PRIMARY_ADMIN' }];
  assert.equal(
    pictureVisible({ ...base, memberships: family, ownerCircles: new Set(['a']) }),
    true,
  );
  assert.equal(
    pictureVisible({ ...base, memberships: family, ownerCircles: new Set(['b']) }),
    false,
  );
  // A waiting request shows the picture to that circle's administrator only.
  assert.equal(
    pictureVisible({ ...base, memberships: admin, ownerRequests: new Set(['a']) }),
    true,
  );
  assert.equal(
    pictureVisible({ ...base, memberships: family, ownerRequests: new Set(['a']) }),
    false,
  );
  assert.equal(
    pictureVisible({ ...base, memberships: admin, ownerRequests: new Set(['b']) }),
    false,
  );
});
