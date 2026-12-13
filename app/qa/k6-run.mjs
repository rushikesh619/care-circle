import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { baseUrl, fixture, qaDatabase } from './fixtures.mjs';

const profile = process.env.QA_PERFORMANCE_PROFILE ?? 'smoke';
assert.ok(['smoke', 'load', 'stress', 'spike', 'soak'].includes(profile));
const url = baseUrl();
const run = process.env.CARE_CIRCLE_QA_RUN;
assert.match(run, /^[a-f0-9]{32}$/);
const health = await fetch(url + '/health/live', {
  redirect: 'error',
  signal: AbortSignal.timeout(2000),
});
assert.equal(health.headers.get('x-carecircle-qa-run'), run);
assert.equal((await health.json()).stage, 'synthetic-qa');
const db = await qaDatabase();
try {
  // Refresh the synthetic fixture between ten-minute segments to respect the 15-minute session.
  const segments = profile === 'soak' ? 12 : 1;
  let failed = false;
  for (let index = 0; index < segments; index++) {
    const f = await fixture(db);
    const env = {
      PATH: process.env.PATH,
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      K6_NO_USAGE_REPORT: 'true',
      QA_K6_PROFILE: profile,
      QA_BASE_URL: url,
      CARE_CIRCLE_QA_RUN: run,
      QA_K6_GROUP: String(f.group),
      QA_K6_TOKEN: f.actors.caregiver.token,
    };
    const result = spawnSync('k6', ['run', '--quiet', 'qa/k6-snapshot.mjs'], {
      env,
      encoding: 'utf8',
      timeout: 700000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const log = (result.stdout ?? '') + (result.stderr ?? '');
    writeFileSync(
      join(process.env.QA_REPORT_DIR, 'k6-' + profile + '-' + (index + 1) + '.log'),
      log,
    );
    console.log(log.slice(-3000));
    if (result.status !== 0 || result.error) {
      console.error('k6 execution failed or is not installed.');
      failed = true;
      break;
    }
  }
  if (failed) process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
