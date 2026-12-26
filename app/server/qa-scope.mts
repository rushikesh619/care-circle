import type mongoose from 'mongoose';
import type { Database } from './db.mts';
import { databaseConfig } from './config.mts';

type Id = mongoose.Types.ObjectId;

// Background operations must never sweep historical real QA groups.
// Outside QA, the application retains its normal unscoped worker behavior.
export async function qaGroupScope(db: Database, groupId?: Id): Promise<{ groupId?: Id }> {
  if (process.env.QA_INFRA_MODE !== 'real' || process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa')
    return {};
  if (!groupId || process.env.NODE_ENV !== 'test')
    throw new Error('Persistent QA background operations require an explicit run-owned group.');
  // Cleanup tests temporarily enable cleanup; validate the underlying guarded target separately.
  const config = databaseConfig({ ...process.env, VAULT_CLEANUP_ENABLED: 'false' });
  if (db.databaseName !== config.options.dbName)
    throw new Error('Persistent QA database identity mismatch.');
  const group = await db.collection('care_groups').findOne({
    _id: groupId,
    synthetic: true,
    qaRun: process.env.CARE_CIRCLE_QA_RUN,
  });
  if (!group) throw new Error('Persistent QA group does not belong to this run.');
  return { groupId };
}
