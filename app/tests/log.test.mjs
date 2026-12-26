import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FRAMES,
  createLogger,
  errorFields,
  logLevel,
  requestFields,
  safeFields,
} from '../server/log.mts';
import { runInRequest, setActor, setRequestId } from '../server/request-context.mts';

const REQUEST = '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  USER = '0000000000000000000000a1',
  GROUP = '0000000000000000000000a2';
function capture(options = {}) {
  const lines = [];
  const logger = createLogger({
    level: 'debug',
    write: (line) => lines.push(line),
    now: () => new Date('2026-12-26T06:00:00.000Z'),
    ...options,
  });
  return { logger, lines, last: () => JSON.parse(lines.at(-1)) };
}

test('logLevel: reads LOG_LEVEL in any case and falls back when it is missing or unknown', () => {
  assert.equal(logLevel('debug'), 'debug');
  assert.equal(logLevel(' WARN '), 'warn');
  assert.equal(logLevel('error'), 'error');
  assert.equal(logLevel(undefined), 'info');
  assert.equal(logLevel(''), 'info');
  assert.equal(logLevel('verbose'), 'info');
  assert.equal(logLevel('nonsense', 'error'), 'error');
});

test('a line is one JSON object with time, level, event and the fields, in that order', () => {
  const { logger, lines } = capture();
  logger.info('request', { requestId: REQUEST, method: 'GET', status: 200, durationMs: 12 });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].includes('\n'), false);
  assert.equal(
    lines[0],
    '{"time":"2026-12-26T06:00:00.000Z","level":"info","event":"request",' +
      '"requestId":"' +
      REQUEST +
      '","method":"GET","status":200,"durationMs":12}',
  );
});

test('lines below the chosen level are not written', () => {
  const { logger, lines } = capture({ level: 'warn' });
  logger.debug('request');
  logger.info('request');
  assert.equal(lines.length, 0);
  logger.warn('request');
  logger.error('request');
  assert.deepEqual(
    lines.map((line) => JSON.parse(line).level),
    ['warn', 'error'],
  );
  assert.equal(logger.level, 'warn');
});

test('safeFields: a field that is not on the list is never written', () => {
  assert.deepEqual(
    safeFields({
      email: 'asha@example.test',
      password: 'fictional-password',
      token: 'eyJhbGciOiJIUzI1NiJ9.e30.x',
      message: 'dup key: { emailNormalized: "asha@example.test" }',
      body: { title: 'Blood test report' },
      phone: '+919876543210',
      title: 'Blood test report',
      medicine: 'Metformin',
      __proto__: 'x',
      constructor: 'x',
    }),
    {},
  );
});

test('safeFields: a listed field is written only when its value has that field’s shape', () => {
  // Ids: database ids and request ids, as text or as an id object; nothing else.
  assert.deepEqual(safeFields({ userId: USER, groupId: GROUP, requestId: REQUEST }), {
    userId: USER,
    groupId: GROUP,
    requestId: REQUEST,
  });
  assert.deepEqual(safeFields({ userId: { toString: () => USER.toUpperCase() } }), {
    userId: USER,
  });
  for (const userId of ['asha@example.test', 'ANONYMOUS', 'Asha Kulkarni', 42, {}, [], true])
    assert.deepEqual(safeFields({ userId }), {});
  // Words start with a letter: a one-time code or a phone number is never a word.
  assert.deepEqual(safeFields({ outcome: 'VERIFY_SENT', step: 'indexes_ready' }), {
    outcome: 'VERIFY_SENT',
    step: 'indexes_ready',
  });
  for (const outcome of ['111111', '+919876543210', 'two words', 'a@b.test', '', 'x'.repeat(65)])
    assert.deepEqual(safeFields({ outcome }), {});
  // Codes are the API's upper-case codes or a driver's number.
  assert.deepEqual(safeFields({ code: 'VERSION_CONFLICT', errorCode: 11000 }), {
    code: 'VERSION_CONFLICT',
    errorCode: 11000,
  });
  assert.deepEqual(safeFields({ code: 'not a code', errorCode: 'dup key: "x"' }), {});
  // Numbers and switches keep their type.
  assert.deepEqual(safeFields({ status: 503, durationMs: 0, slow: true }), {
    status: 503,
    durationMs: 0,
    slow: true,
  });
  assert.deepEqual(safeFields({ status: '503', durationMs: 1.5, slow: 'true', sent: NaN }), {});
  // Routes hold no query string and no spaces.
  assert.deepEqual(safeFields({ route: '/api/v2/groups/:id/tasks' }), {
    route: '/api/v2/groups/:id/tasks',
  });
  assert.deepEqual(safeFields({ route: '/api/v2/tasks?title=Blood test' }), {});
  // Missing values are left out, not written as null.
  assert.deepEqual(safeFields({ userId: undefined, code: null }), {});
});

test('safeFields: stack frames are kept only in the shape a runtime writes them, at most eight', () => {
  const good = [
    'at ensure (file:///app/server/rules.mts:12:9)',
    'at async file:///app/server/index.mts:240:3',
    'at new Fault (/app/server/rules.mts:3:5)',
    'at Object.<anonymous> (node:internal/process/task_queues:105:5)',
    'at /assets/index-Bx3k9.js:1:2345',
  ];
  assert.deepEqual(safeFields({ frames: good }), { frames: good });
  const bad = [
    'Error: dup key: { emailNormalized: "asha@example.test" }',
    'at reading "Blood test report" (/x.js:1:1)',
    'at f (/x.js:1:1) asha@example.test said "hello"',
    // Not a file location.
    'at asha@example.test:1:1',
    'at f (index 0)',
    'at f (x.js)',
    42,
    null,
  ];
  assert.deepEqual(safeFields({ frames: [...bad, good[0]] }), { frames: [good[0]] });
  assert.deepEqual(safeFields({ frames: bad }), {});
  assert.deepEqual(safeFields({ frames: 'at f (/x.js:1:1)' }), {});
  const many = Array.from({ length: 20 }, (_, i) => 'at f' + i + ' (/x.js:' + i + ':1)');
  assert.equal(safeFields({ frames: many }).frames.length, MAX_FRAMES);
});

test('errorFields: class, safe code and frames, never the message', () => {
  const error = new Error('E11000 dup key: { emailNormalized: "asha@example.test" }');
  error.name = 'MongoServerError';
  error.code = 11000;
  const { logger, lines, last } = capture();
  logger.error('request', errorFields(error));
  assert.equal(last().errorName, 'MongoServerError');
  assert.equal(last().errorCode, 11000);
  assert.ok(last().frames.length > 0 && last().frames.every((frame) => frame.startsWith('at ')));
  assert.equal(lines[0].includes('example.test'), false);
  assert.equal(lines[0].includes('dup key'), false);
  assert.deepEqual(errorFields('boom'), { errorName: 'NonError' });
  assert.deepEqual(errorFields(undefined), { errorName: 'NonError' });
});

test('an event name that is not a plain word is replaced, so it cannot carry text', () => {
  const { logger, last } = capture();
  logger.info('user asha@example.test signed in');
  assert.equal(last().event, 'unnamed');
  logger.info('job');
  assert.equal(last().event, 'job');
});

test('fields from the context are added to every line, and a line’s own fields win', () => {
  const { logger, last } = capture({ context: () => ({ requestId: REQUEST, userId: USER }) });
  logger.info('email', { outcome: 'VERIFY_SENT' });
  assert.deepEqual(
    [last().requestId, last().userId, last().outcome],
    [REQUEST, USER, 'VERIFY_SENT'],
  );
  logger.info('email', { userId: GROUP });
  assert.equal(last().userId, GROUP);
});

test('requestFields: the request being handled and its signed-in user; nothing outside one', () => {
  assert.deepEqual(requestFields(), {});
  runInRequest(() => {
    setRequestId(REQUEST);
    // Not signed in yet: the placeholder actor is not an id and is left out of the line.
    assert.deepEqual(safeFields(requestFields()), { requestId: REQUEST });
    setActor(USER);
    assert.deepEqual(safeFields(requestFields()), { requestId: REQUEST, userId: USER });
  });
});

test('a failing writer never throws into the code that logged', () => {
  const logger = createLogger({
    write: () => {
      throw new Error('stream closed');
    },
  });
  assert.doesNotThrow(() => logger.error('request', { status: 503 }));
});
