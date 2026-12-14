import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { SignJWT } from 'jose';
import { secret, hash } from '../server/identity.mts';
import { baseUrl, fixture, qaDatabase } from './fixtures.mjs';

const profile = process.env.QA_PERFORMANCE_PROFILE ?? 'smoke';
const sizes = { smoke: 5, load: 50, stress: 250, spike: 250, soak: 50 };
if (process.env.QA_INFRA_MODE === 'real' && profile !== 'smoke')
  throw new Error('Real QA initially permits only the bounded smoke workload.');
assert.ok(Object.hasOwn(sizes, profile));
const url = baseUrl(),
  run = process.env.CARE_CIRCLE_QA_RUN;
assert.match(run, /^[a-f0-9]{32}$/);
const health = await fetch(url + '/health/live', {
  redirect: 'error',
  signal: AbortSignal.timeout(2000),
});
assert.equal(health.headers.get('x-carecircle-qa-run'), run);
assert.equal((await health.json()).stage, 'synthetic-qa');
const db = await qaDatabase();
assert.equal(db.databaseName, 'carecircle_qa_' + run);
const dir = mkdtempSync(join(tmpdir(), 'carecircle-k6-'));
try {
  const users = [];
  const fixtures = [];
  for (let i = 0; i < sizes[profile]; i++) fixtures.push(await fixture(db));
  for (const f of fixtures) {
    const a = f.actors.caregiver;
    const expiresAt = new Date(Date.now() + 4 * 3600000);
    const familyId = new mongoose.Types.ObjectId();
    await db
      .collection('sessions')
      .updateOne(
        { _id: a.sid, userId: a.userId },
        { $set: { familyId, expiresAt, revokedAt: null } },
      );
    const token = await new SignJWT({ sid: String(a.sid), epoch: 1 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(a.userId))
      .setIssuer('carecircle-local')
      .setAudience('carecircle-api')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(process.env.JWT_SECRET));
    const actor = { token, group: String(f.group), task: String(f.task), item: String(f.check) };
    if (profile === 'soak') {
      const raw = secret();
      await db.collection('refresh_tokens').insertOne({
        _id: new mongoose.Types.ObjectId(),
        sessionId: a.sid,
        userId: a.userId,
        familyId,
        tokenHash: hash(raw),
        expiresAt,
        purgeAfter: expiresAt,
        createdAt: new Date(),
        consumedAt: null,
      });
      actor.refresh = raw;
    }
    users.push(actor);
  }
  const fixturePath = join(dir, 'users.json');
  writeFileSync(fixturePath, JSON.stringify(users), { mode: 0o600 });
  const env = {
    PATH: process.env.PATH,
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    K6_NO_USAGE_REPORT: 'true',
    QA_K6_PROFILE: profile,
    QA_BASE_URL: url,
    CARE_CIRCLE_QA_RUN: run,
    QA_K6_FIXTURES: fixturePath,
  };
  const logPath = join(process.env.QA_REPORT_DIR, 'k6-' + profile + '.log');
  const child = spawn('k6', ['run', '--quiet', 'qa/k6-snapshot.mjs'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '',
    sampling = false;
  const samples = [];
  const capture = (chunk) => {
    if (log.length < 8 * 1024 * 1024) log += chunk.toString();
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  const sample = async () => {
    if (sampling) return;
    sampling = true;
    try {
      const status = await db.admin().command({ serverStatus: 1 }, { maxTimeMS: 3000 });
      const pid = process.env.QA_API_PID;
      let api = null;
      if (/^[1-9][0-9]*$/.test(pid ?? '') && process.platform === 'linux') {
        try {
          const proc = readFileSync('/proc/' + pid + '/status', 'utf8');
          api = { rssKb: Number(/VmRSS:\s+(\d+)/.exec(proc)?.[1] ?? 0) };
          const stat = readFileSync('/proc/' + pid + '/stat', 'utf8')
            .split(') ')[1]
            .split(' ');
          api.cpuTicks = Number(stat[11]) + Number(stat[12]);
        } catch {
          api = null;
        }
      }
      const docker = spawnSync(
        'docker',
        ['stats', '--no-stream', '--format', '{{json .}}', 'carecircle-qa-' + run],
        { encoding: 'utf8', timeout: 8000 },
      );
      const mongo = docker.status === 0 ? JSON.parse(docker.stdout.trim()) : null;
      samples.push({
        at: new Date().toISOString(),
        api,
        mongo: mongo ? { cpu: mongo.CPUPerc, memory: mongo.MemUsage } : null,
        connections: status.connections?.current,
      });
    } catch {
      samples.push({ at: new Date().toISOString(), unavailable: true });
    } finally {
      sampling = false;
    }
  };
  const interval = setInterval(() => {
    void sample();
  }, 15000);
  const timeout = setTimeout(() => child.kill('SIGKILL'), profile === 'soak' ? 7500000 : 750000);
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code));
    });
  } finally {
    clearInterval(interval);
    clearTimeout(timeout);
    while (sampling) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  writeFileSync(logPath, log);
  writeFileSync(
    join(process.env.QA_REPORT_DIR, 'k6-resource-' + profile + '.json'),
    JSON.stringify(samples, null, 2),
  );
  console.log(log.slice(-3500));
  assert.equal(result, 0, 'k6 workload failed');
  for (const actor of users) {
    const task = await db
      .collection('tasks')
      .findOne({ _id: new mongoose.Types.ObjectId(actor.task) });
    assert.ok(task && task.version >= 1);
    const count = await db
      .collection('idempotency_records')
      .countDocuments({ responseRef: task._id });
    assert.equal(task.version, count + 1);
    for (const [collection, filter] of [
      ['audit_logs', { entityId: task._id }],
      ['outbox_events', { aggregateId: task._id }],
    ]) {
      assert.equal(await db.collection(collection).countDocuments(filter), count);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
  await mongoose.disconnect();
}
