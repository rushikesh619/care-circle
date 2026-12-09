import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const schema = JSON.parse(
  readFileSync(new URL('../src/api-schemas.json', import.meta.url), 'utf8'),
);
const source = readFileSync(new URL('../src/api-response.ts', import.meta.url), 'utf8').replace(
  "import definitions from './api-schemas.json';",
  'const definitions = ' + JSON.stringify(schema) + ';',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext },
});
const { parseResponse, tokenClaims, human } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);
const id = '0123456789abcdef01234567';
test('typed pages preserve exact authorized rows and reject unexpected fields', () => {
  const item = {
    id,
    groupId: id,
    version: 1,
    type: 'DOSE_MISSED_ALERT',
    priority: 'HIGH',
    state: 'UNREAD',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const page = { items: [item], nextCursor: null };
  assert.deepEqual(parseResponse('NotificationPage', page), page);
  assert.throws(
    () =>
      parseResponse('NotificationPage', {
        items: [{ ...item, secret: 'hidden' }],
        nextCursor: null,
      }),
    /INVALID_API_RESPONSE/,
  );
  assert.throws(
    () =>
      parseResponse('NotificationPage', { items: [{ ...item, version: '1' }], nextCursor: null }),
    /INVALID_API_RESPONSE/,
  );
});
test('upload policy and token claims reject malformed data', () => {
  const upload = {
    id,
    version: 1,
    state: 'PENDING',
    expiresAt: '2026-01-01T00:00:00.000Z',
    formFields: { key: 'staging/example' },
  };
  assert.deepEqual(parseResponse('Upload', upload), upload);
  assert.throws(
    () => parseResponse('Upload', { ...upload, formFields: { key: 123 } }),
    /INVALID_API_RESPONSE/,
  );
  const token =
    'e30.' + Buffer.from(JSON.stringify({ sub: id, exp: 123 })).toString('base64url') + '.test';
  assert.deepEqual(tokenClaims(token), { sub: id, exp: 123 });
  assert.throws(() => tokenClaims('invalid'), /INVALID_SESSION_TOKEN/);
  assert.equal(human({ secret: 'never display' }), 'Unknown');
});
