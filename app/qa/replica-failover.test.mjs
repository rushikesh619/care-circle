import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';

test('QA-DR-02 three-node isolated Mongo election preserves majority-committed data', async (t) => {
  const run = process.env.CARE_CIRCLE_QA_RUN;
  assert.match(run, /^[a-f0-9]{32}$/);
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.CARE_CIRCLE_STAGE, 'synthetic-qa');
  const image = process.env.QA_MONGO_IMAGE;
  assert.equal(image, 'carecircle-qa-mongo:' + run);
  const docker = (args, timeout = 30000) => {
    const result = spawnSync('docker', args, { encoding: 'utf8', timeout });
    assert.equal(result.status, 0, 'Docker operation failed: ' + args[0]);
    return result.stdout.trim();
  };
  assert.match(
    docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']),
    /^(unix:\/\/|npipe:\/\/)/,
  );
  const network = 'carecircle-qa-repl-' + run;
  const names = [0, 1, 2].map((i) => network + '-' + i);
  const created = [],
    clients = [];
  let networkCreated = false,
    paused;
  async function eventually(fn, timeout = 60000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try {
        const result = await fn();
        if (result) return result;
      } catch {
        /* election or connection transition */
      }
      await delay(500);
    }
    throw new Error('Bounded replica election or replication deadline exceeded.');
  }
  const admin = (i) => clients[i].db('admin');
  const rows = (i) => clients[i].db('qa_dr_' + run).collection('markers');
  const primary = async (exclude = -1) => {
    for (let i = 0; i < clients.length; i++) {
      if (i === exclude) continue;
      try {
        if ((await admin(i).command({ hello: 1 })).isWritablePrimary) return { i };
      } catch {
        /* election in progress */
      }
    }
    return null;
  };
  try {
    docker(['network', 'create', '--label', 'carecircle.qa=' + run, network]);
    networkCreated = true;
    for (const name of names) {
      docker([
        'run',
        '--detach',
        '--name',
        name,
        '--label',
        'carecircle.qa=' + run,
        '--network',
        network,
        '--publish',
        '127.0.0.1::27017',
        '--tmpfs',
        '/data/db:uid=999,gid=999,mode=0700',
        '--tmpfs',
        '/data/configdb:uid=999,gid=999,mode=0700',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        image,
        '--replSet',
        'qa-dr',
        '--bind_ip_all',
      ]);
      created.push(name);
      const mapping = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(docker(['port', name, '27017/tcp']));
      assert.ok(mapping);
      clients.push(
        new mongoose.mongo.MongoClient(
          'mongodb://127.0.0.1:' + mapping[1] + '/?directConnection=true',
          {
            serverSelectionTimeoutMS: 2000,
            connectTimeoutMS: 2000,
            readPreference: 'secondaryPreferred',
          },
        ),
      );
    }
    for (let i = 0; i < clients.length; i++)
      await eventually(async () => {
        await admin(i).command({ hello: 1 });
        return true;
      });
    await admin(0).command({
      replSetInitiate: {
        _id: 'qa-dr',
        members: names.map((name, i) => ({ _id: i, host: name + ':27017' })),
      },
    });
    const old = (await eventually(() => primary())).i;
    await rows(old).insertOne(
      { _id: 'committed-before', value: 1 },
      { writeConcern: { w: 'majority', wtimeout: 15000 } },
    );
    const started = performance.now();
    docker(['pause', names[old]]);
    paused = names[old];
    const elected = (await eventually(() => primary(old), 75000)).i;
    assert.notEqual(elected, old);
    assert.equal(
      (
        await rows(elected).findOne(
          { _id: 'committed-before' },
          { readPreference: 'primary', readConcern: { level: 'majority' } },
        )
      )?.value,
      1,
    );
    await rows(elected).insertOne(
      { _id: 'committed-after', value: 2 },
      { writeConcern: { w: 'majority', wtimeout: 15000 } },
    );
    t.diagnostic('DATABASE_ELECTION_AND_WRITE_MS ' + Math.round(performance.now() - started));
    docker(['unpause', paused]);
    paused = undefined;
    await eventually(
      async () =>
        (
          await rows(old).findOne(
            { _id: 'committed-after' },
            { readPreference: 'secondaryPreferred' },
          )
        )?.value === 2,
      75000,
    );
    assert.equal(await rows(old).countDocuments({}), 2);
  } finally {
    if (paused) docker(['unpause', paused]);
    await Promise.allSettled(clients.map((c) => c.close()));
    for (const name of created.reverse()) docker(['rm', '-f', name]);
    if (networkCreated) docker(['network', 'rm', network]);
  }
});
