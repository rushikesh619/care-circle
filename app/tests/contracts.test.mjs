import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { dto, input, output } from '../server/contracts.mjs';

test('typed projection converts BSON ids and dates, strips unapproved fields', () => {
  const id = new mongoose.Types.ObjectId('0123456789abcdef01234567');
  const result = dto('User', {
    _id: id,
    name: 'Fictional user',
    timezone: 'Asia/Kolkata',
    passwordHash: 'not disclosed',
  });
  assert.deepEqual(result, {
    id: id.toHexString(),
    name: 'Fictional user',
    timezone: 'Asia/Kolkata',
  });
  assert.throws(
    () => output('User', { ...result, passwordHash: 'not disclosed' }),
    /DEPENDENCY_UNAVAILABLE/,
  );
});
test('typed contract input rejects malformed bodies and unsupported fields', () => {
  assert.throws(
    () => input('/auth/login', 'post', { identifier: 'test@example.test' }),
    /INVALID_REQUEST/,
  );
  assert.throws(
    () =>
      input('/auth/login', 'post', {
        identifier: 'test@example.test',
        password: 'fictional-test-password',
        isAdmin: true,
      }),
    /INVALID_REQUEST/,
  );
});
