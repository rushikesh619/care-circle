/* global __ENV */
import http from 'k6/http';
import { check, sleep } from 'k6';

const profile = __ENV.QA_K6_PROFILE;
const url = __ENV.QA_BASE_URL;
const token = __ENV.QA_K6_TOKEN;
const group = __ENV.QA_K6_GROUP;
const run = __ENV.CARE_CIRCLE_QA_RUN;
if (
  !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(url ?? '') ||
  !/^[a-f0-9]{24}$/.test(group ?? '') ||
  !/^[a-f0-9]{32}$/.test(run ?? '') ||
  !token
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
  soak: { vus: 50, duration: '10m' },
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

export default function () {
  const result = http.get(url + '/api/v2/groups/' + group + '/snapshot', {
    headers: { Authorization: 'Bearer ' + token, Origin: url },
    tags: { name: 'authenticated-snapshot' },
    redirects: 0,
    timeout: '15s',
  });
  check(result, {
    'snapshot status is 200': (r) => r.status === 200,
    'snapshot belongs to synthetic fixture': (r) =>
      r.status === 200 && r.json('group.id') === group,
  });
  sleep(1);
}

export function handleSummary(data) {
  return { stdout: JSON.stringify(data, null, 2) + '\n' };
}
