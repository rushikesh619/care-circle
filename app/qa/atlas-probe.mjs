import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { ensureDatabaseIndexes } from '../server/db.mts';
import { databaseConfig } from '../server/config.mts';

let phase = 'connect';
let commandCode = 0;
let commandFailure;
function category(error) {
  const message = String(error?.errmsg ?? error?.message ?? '');
  if (/not allowed to do action|not authorized|unauthorized|permission denied/i.test(message))
    return 'authorization';
  if (/Missing or incompatible required index/.test(message)) return 'index-mismatch';
  if (/maximum|too many|quota|limit exceeded|exceeds.*limit/i.test(message))
    return 'resource-limit';
  if (/not supported|unsupported|not allowed or the syntax/i.test(message))
    return 'unsupported-command';
  if (commandCode === 18 || error?.code === 18) return 'authentication';
  if (commandCode === 13 || error?.code === 13) return 'authorization';
  if (commandCode === 8000 || error?.code === 8000) return 'atlas-error';
  if (error?.name === 'MongoServerSelectionError') return 'server-selection';
  if (error?.name === 'MongoNetworkError') return 'network';
  if (error?.name === 'MongoNetworkTimeoutError') return 'network-timeout';
  if (error?.name === 'AssertionError') return 'assertion';
  return 'database-operation';
}
function passed() {
  console.log('ATLAS_DIAGNOSTIC ' + phase + ' PASS');
}

try {
  assert.equal(process.env.QA_INFRA_MODE, 'real');
  const config = databaseConfig();
  await mongoose.connect(config.uri, { ...config.options, monitorCommands: true });
  const client = mongoose.connection.getClient();
  client.on('commandFailed', (event) => {
    const code = event.failure?.code;
    if (Number.isSafeInteger(code) && code > 0 && code <= 999999) {
      commandCode = code;
      commandFailure = event.failure;
    }
  });
  passed();
  phase = 'hello';
  const connected = mongoose.connection.db;
  assert.equal(connected.databaseName, 'carecircle_qa_atlas');
  const hello = await connected.admin().command({ hello: 1 });
  assert.ok(hello.setName && hello.logicalSessionTimeoutMinutes && hello.isWritablePrimary);
  passed();
  phase = 'index-verify';
  commandCode = 0;
  commandFailure = undefined;
  await ensureDatabaseIndexes(client.db('carecircle_synthetic'), false);
  const db = connected;
  passed();
  phase = 'write';
  commandCode = 0;
  commandFailure = undefined;
  const marker = randomUUID();
  const collection = db.collection('qa_connectivity');
  await collection.insertOne({ marker, synthetic: true });
  assert.equal(await collection.countDocuments({ marker }), 1);
  passed();
  phase = 'rollback';
  commandCode = 0;
  commandFailure = undefined;
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    await collection.insertOne({ marker, rollback: true }, { session });
    await session.abortTransaction();
  } finally {
    await session.endSession();
  }
  assert.equal(await collection.countDocuments({ marker }), 1);
  passed();
} catch (error) {
  const code = commandCode || error?.code;
  const safeCode = Number.isSafeInteger(code) && code > 0 && code <= 999999 ? code : 0;
  const reason = category(commandFailure ?? error);
  console.log('ATLAS_DIAGNOSTIC ' + phase + ' FAIL code=' + safeCode + ' category=' + reason);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
