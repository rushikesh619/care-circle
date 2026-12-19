/* global __ENV, open */
import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { randomBytes } from 'k6/crypto';

const profile = __ENV.QA_K6_PROFILE;
const url = __ENV.QA_BASE_URL;
const users = JSON.parse(open(__ENV.QA_K6_FIXTURES));
let session;
let nextRefresh;
let iteration = 0;
const run = __ENV.CARE_CIRCLE_QA_RUN;
if (
  !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(url ?? '') ||
  !/^[a-f0-9]{32}$/.test(run ?? '') ||
  !Array.isArray(users) ||
  !users.length
)
  throw new Error('Isolated authenticated QA fixture required.');

const profiles = {
  smoke: { vus: 5, duration: '30s' },
  load: {
    stages: [
      { duration: '1m', target: 50 },
      { duration: '8m', target: 50 },
      { duration: '1m', target: 0 },
    ],
  },
  stress: {
    stages: [
      { duration: '2m', target: 50 },
      { duration: '2m', target: 100 },
      { duration: '2m', target: 250 },
      { duration: '3m', target: 250 },
      { duration: '1m', target: 0 },
    ],
  },
  spike: {
    stages: [
      { duration: '1m', target: 10 },
      { duration: '10s', target: 250 },
      { duration: '1m', target: 250 },
      { duration: '10s', target: 10 },
      { duration: '2m', target: 10 },
    ],
  },
  soak: { vus: 50, duration: '2h' },
};
if (!Object.prototype.hasOwnProperty.call(profiles, profile))
  throw new Error('Unknown QA performance profile.');
export const options = {
  ...profiles[profile],
  maxRedirects: 0,
  thresholds: {
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
    http_req_duration: ['p(95)<=2000'],
  },
};

export function setup() {
  const result = http.get(url + '/health/live', { redirects: 0 });
  if (result.status !== 200 || result.headers['X-Carecircle-Qa-Run'] !== run) {
    throw new Error('QA API identity mismatch.');
  }
}

function uuid() {
  const bytes = new Uint8Array(randomBytes(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}
export default function () {
  if (!session) {
    session = users[exec.vu.idInTest - 1];
    if (!session) throw new Error('Missing independent synthetic VU');
    nextRefresh = Date.now() + 120000 + (exec.vu.idInTest - 1) * 8000;
  }
  if (profile === 'soak' && Date.now() >= nextRefresh) {
    const refreshed = http.post(url + '/api/v2/auth/refresh', null, {
      headers: { Origin: url },
      cookies: { cc_refresh_token: { value: session.refresh, replace: true } },
      redirects: 0,
      tags: { name: 'refresh-session' },
    });
    if (!check(refreshed, { 'session refresh succeeds': (r) => r.status === 200 })) {
      sleep(1);
      return;
    }
    session.token = refreshed.json('accessToken');
    const cookie = refreshed.cookies.cc_refresh_token?.[0]?.value;
    if (!cookie) throw new Error('Missing rotated cookie');
    session.refresh = cookie;
    nextRefresh += 480000;
  }
  const headers = { Authorization: 'Bearer ' + session.token, Origin: url };
  const result = http.get(url + '/api/v2/groups/' + session.group + '/snapshot', {
    headers,
    tags: { name: 'authenticated-snapshot' },
    redirects: 0,
    timeout: '15s',
  });
  if (
    !check(result, {
      'snapshot status is 200': (r) => r.status === 200,
      'snapshot belongs to synthetic fixture': (r) =>
        r.status === 200 && r.json('group.id') === session.group,
    })
  ) {
    sleep(1);
    return;
  }
  if (iteration++ % 5 === 0) {
    const task = result.json('tasks').find((t) => t.id === session.task);
    if (!task) throw new Error('Missing synthetic task');
    const item = task.checklist.find((c) => c.id === session.item);
    const changed = http.patch(
      url + '/api/v2/tasks/' + session.task + '/checklist/' + session.item,
      JSON.stringify({
        assignmentVersion: task.assignmentVersion,
        isDone: !item.isDone,
        clientOccurredAt: new Date().toISOString(),
      }),
      {
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Idempotency-Key': uuid(),
          'If-Match': '"' + task.version + '"',
        },
        tags: { name: 'checklist-mutation' },
        redirects: 0,
        timeout: '15s',
      },
    );
    check(changed, {
      'checklist mutation succeeds': (r) => r.status === 200,
      'checklist version increments': (r) =>
        r.status === 200 && r.json('version') === task.version + 1,
    });
  }
  sleep(1);
}

export function handleSummary(data) {
  return { stdout: JSON.stringify(data, null, 2) + '\n' };
}
