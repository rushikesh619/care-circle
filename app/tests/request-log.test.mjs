import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createLogger } from '../server/log.mts';
import {
  SLOW_REQUEST_MS,
  groupIdOf,
  quietRoute,
  requestLevel,
  requestLog,
  safeRoute,
} from '../server/request-log.mts';
import { runInRequest, setActor } from '../server/request-context.mts';

const REQUEST = '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  USER = '0000000000000000000000a1',
  GROUP = '0000000000000000000000a2',
  TASK = '0000000000000000000000a3';

test('safeRoute: ids become ":id", the query string goes, route words stay', () => {
  assert.equal(
    safeRoute('/api/v2/groups/' + GROUP + '/tasks/' + TASK + '/notes?cursor=abc&q=Blood%20test'),
    '/api/v2/groups/:id/tasks/:id/notes',
  );
  assert.equal(
    safeRoute('/api/v2/auth/password-reset/request'),
    '/api/v2/auth/password-reset/request',
  );
  assert.equal(safeRoute('/api/v2/privacy-requests/' + REQUEST), '/api/v2/privacy-requests/:id');
  assert.equal(safeRoute('/health/live'), '/health/live');
  assert.equal(safeRoute('/api/v2/'), '/api/v2');
});

test('safeRoute: anything that is not a route word or an id is not written', () => {
  // A value in a path could be something a person typed, or a secret.
  assert.equal(safeRoute('/api/v2/invites/K7Q2-M9XD'), '/api/v2/invites/:value');
  assert.equal(safeRoute('/api/v2/search/asha@example.test'), '/api/v2/search/:value');
  assert.equal(safeRoute('/api/v2/tasks/Blood%20test%20report'), '/api/v2/tasks/:value');
  assert.equal(safeRoute('/api/v2/x/' + 'a'.repeat(25)), '/api/v2/x/:value');
  assert.equal(safeRoute('/internal/reconcile#fragment'), '/internal/reconcile');
  // A very deep path is cut, not written in full.
  assert.equal(safeRoute('/api/' + 'a/'.repeat(40)).split('/').length, 13);
});

test('safeRoute: files of the built app are one route', () => {
  for (const url of ['/', '/index.html', '/assets/index-Bx3k9.js', '/sw.js?v=2', '/apiary'])
    assert.equal(safeRoute(url), '/:file');
});

test('groupIdOf: the care circle a path names, if any', () => {
  assert.equal(groupIdOf('/api/v2/groups/' + GROUP + '/snapshot?x=1'), GROUP);
  assert.equal(groupIdOf('/api/v2/groups/' + GROUP), GROUP);
  assert.equal(groupIdOf('/api/v2/groups'), undefined);
  assert.equal(groupIdOf('/api/v2/tasks/' + TASK), undefined);
  assert.equal(groupIdOf('/api/v2/groups/not-an-id/snapshot'), undefined);
});

test('quietRoute: only successful polls, health checks and app files can be quiet', () => {
  assert.equal(quietRoute('GET', '/health/live'), true);
  assert.equal(quietRoute('GET', '/api/v2/groups/:id/sync-status'), true);
  assert.equal(quietRoute('GET', '/api/v2/notifications/unread-count'), true);
  assert.equal(quietRoute('GET', '/:file'), true);
  assert.equal(quietRoute('HEAD', '/:file'), true);
  assert.equal(quietRoute('GET', '/api/v2/groups/:id/snapshot'), false);
  assert.equal(quietRoute('POST', '/api/v2/notifications/unread-count'), false);
});

test('requestLevel: failures are errors, refusals and slow answers warnings, the rest information', () => {
  assert.equal(requestLevel(200, false, false), 'info');
  assert.equal(requestLevel(204, true, false), 'debug');
  assert.equal(requestLevel(200, true, true), 'warn');
  assert.equal(requestLevel(401, true, false), 'warn');
  assert.equal(requestLevel(409, false, false), 'warn');
  assert.equal(requestLevel(500, false, false), 'error');
  assert.equal(requestLevel(503, true, false), 'error');
  // Deliberately not offered: a planned answer, not a failure.
  assert.equal(requestLevel(501, false, false), 'warn');
  assert.equal(SLOW_REQUEST_MS, 1000);
});

/** A request and response just real enough for the middleware: fields and the two events. */
function exchange(url, method = 'GET') {
  const res = Object.assign(new EventEmitter(), { statusCode: 200, writableFinished: false });
  return { req: { requestId: REQUEST, method, originalUrl: url }, res };
}
function logging(level = 'debug') {
  const lines = [];
  let time = 0;
  const logger = createLogger({ level, write: (line) => lines.push(JSON.parse(line)) });
  const handler = requestLog(logger, { clock: () => time });
  return { lines, handler, advance: (ms) => (time += ms) };
}

test('a finished request writes exactly one line: who, what, the answer and how long', () => {
  const { lines, handler, advance } = logging();
  const { req, res } = exchange('/api/v2/groups/' + GROUP + '/tasks?status=OPEN', 'POST');
  runInRequest(() => {
    handler(req, res, () => setActor(USER));
  });
  advance(42.4);
  res.statusCode = 201;
  res.writableFinished = true;
  res.emit('finish');
  res.emit('close');
  assert.equal(lines.length, 1);
  const { time, ...line } = lines[0];
  assert.match(time, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(line, {
    level: 'info',
    event: 'request',
    requestId: REQUEST,
    userId: USER,
    groupId: GROUP,
    method: 'POST',
    route: '/api/v2/groups/:id/tasks',
    durationMs: 42,
    status: 201,
  });
});

test('a request with nobody signed in has no user, and a slow one is a warning marked slow', () => {
  const { lines, handler, advance } = logging();
  const { req, res } = exchange('/api/v2/auth/login', 'POST');
  runInRequest(() => handler(req, res, () => {}));
  advance(1500);
  res.writableFinished = true;
  res.emit('finish');
  assert.equal(lines[0].level, 'warn');
  assert.equal(lines[0].slow, true);
  assert.equal(lines[0].durationMs, 1500);
  assert.equal(Object.hasOwn(lines[0], 'userId'), false);
  assert.equal(Object.hasOwn(lines[0], 'groupId'), false);
});

test('successful polls and health checks are written at debug level only', () => {
  const quiet = logging('info');
  for (const url of ['/health/live', '/api/v2/groups/' + GROUP + '/sync-status', '/assets/a.js']) {
    const { req, res } = exchange(url);
    quiet.handler(req, res, () => {});
    res.writableFinished = true;
    res.emit('finish');
  }
  assert.equal(quiet.lines.length, 0);
  // The same poll refused is always written.
  const { req, res } = exchange('/api/v2/groups/' + GROUP + '/sync-status');
  quiet.handler(req, res, () => {});
  res.statusCode = 401;
  res.writableFinished = true;
  res.emit('finish');
  assert.equal(quiet.lines.length, 1);
  assert.equal(quiet.lines[0].level, 'warn');
  assert.equal(quiet.lines[0].status, 401);
});

test('a connection that closes before the answer is sent is written once, as aborted', () => {
  const { lines, handler } = logging();
  const { req, res } = exchange('/api/v2/groups/' + GROUP + '/snapshot');
  handler(req, res, () => {});
  res.emit('close');
  res.emit('close');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'warn');
  assert.equal(lines[0].aborted, true);
  assert.equal(Object.hasOwn(lines[0], 'status'), false);
});
