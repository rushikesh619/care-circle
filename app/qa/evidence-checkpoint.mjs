import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseConfig } from '../server/config.mts';
import { projectRecord } from './evidence-rules.mjs';

export function evidenceDirectory(db) {
  const run = process.env.CARE_CIRCLE_QA_RUN;
  const report = process.env.QA_REPORT_DIR;
  if (!report) return null;
  const config = databaseConfig();
  if (process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa' || db.databaseName !== config.options.dbName)
    throw new Error('Evidence requires isolated synthetic database');
  const root = fileURLToPath(new URL('../qa-results/', import.meta.url));
  const destination = resolve(report);
  if (dirname(destination) !== resolve(root) || !destination.endsWith('-' + run.slice(0, 8)))
    throw new Error('Invalid QA evidence directory');
  const directory = join(destination, 'data-evidence');
  mkdirSync(directory, { recursive: true });
  return directory;
}
export async function checkpoint(db, label, group, collections) {
  const directory = evidenceDirectory(db);
  if (!directory) return;
  if (!/^[a-z0-9-]{1,80}$/.test(label) || typeof group?.toHexString !== 'function')
    throw new Error('Invalid evidence checkpoint');
  const records = {};
  for (const name of collections) {
    const filter = { groupId: group };
    const collection = db.collection(name);
    records[name] = {
      count: await collection.countDocuments(filter),
      records: (await collection.find(filter).sort({ _id: 1 }).limit(100).toArray()).map((row) =>
        projectRecord(name, row),
      ),
    };
  }
  const target = join(directory, 'checkpoints');
  mkdirSync(target, { recursive: true });
  writeFileSync(
    join(target, label + '.json'),
    JSON.stringify(
      {
        label,
        groupId: group.toHexString(),
        capturedAt: new Date().toISOString(),
        collections: records,
      },
      null,
      2,
    ),
  );
}
