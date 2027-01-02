import mongoose from 'mongoose';
import { setTimeout as delay } from 'node:timers/promises';
import { databaseConfig } from '../server/config.mts';

if (process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa' || process.env.NODE_ENV !== 'test')
  throw new Error('Only the disposable QA replica set may be initialized.');
const { uri } = databaseConfig();
const port = new URL(uri).port;
const target = 'mongodb://127.0.0.1:' + port + '/admin?directConnection=true';
const end = Date.now() + 60000;
let ready = false;
while (Date.now() < end && !ready) {
  const client = new mongoose.mongo.MongoClient(target, {
    serverSelectionTimeoutMS: 1500,
    connectTimeoutMS: 1500,
  });
  try {
    const admin = client.db('admin');
    const hello = await admin.command({ hello: 1 });
    if (hello.setName && hello.setName !== 'qa') throw new Error('Unexpected replica set');
    if (hello.setName === 'qa' && hello.isWritablePrimary === true) {
      ready = true;
    } else if (hello.isreplicaset === true && !hello.setName) {
      await admin.command({
        replSetInitiate: { _id: 'qa', members: [{ _id: 0, host: '127.0.0.1:27017' }] },
      });
    }
  } catch {
    // Startup and election are asynchronous; bounded retry. Never log connection details.
  } finally {
    await client.close();
  }
  if (!ready) await delay(1000);
}
if (!ready) throw new Error('Disposable QA replica set did not become primary.');
console.log('Disposable QA replica set initialized and writable.');
