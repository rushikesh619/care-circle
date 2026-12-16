// Audit fields and soft delete for every collection: createdAt/updatedAt (Mongoose timestamps),
// createdBy/updatedBy (request actor) and isDeleted (default false). Pure helpers used by the
// data layer so individual queries never maintain these fields themselves.
type Doc = Record<string, unknown>;
const isObject = (x: unknown): x is Doc => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Adds "not deleted" unless the caller already constrains isDeleted. Missing counts as false. */
export function notDeleted<F extends object>(filter: F | undefined): F & Doc {
  const base: Doc = { ...(filter ?? {}) };
  if (!Object.hasOwn(base, 'isDeleted')) base.isDeleted = { $ne: true };
  return base as F & Doc;
}

/**
 * New document: timestamps are left to Mongoose; createdBy/updatedBy default to the actor while
 * explicit domain values (for example a task's createdBy) are kept; isDeleted starts false.
 */
export function stampInsert<D extends object>(doc: D, actor: unknown, newId: () => unknown): D {
  const out: Doc = { ...doc };
  delete out.createdAt;
  delete out.updatedAt;
  if (out._id === undefined) out._id = newId();
  if (out.createdBy === undefined) out.createdBy = actor;
  if (out.updatedBy === undefined) out.updatedBy = actor;
  if (out.isDeleted === undefined) out.isDeleted = false;
  return out as D;
}

const has = (op: unknown, key: string) => isObject(op) && Object.hasOwn(op, key);

/**
 * Update: removes createdAt/updatedAt so Mongoose timestamps own them (MongoDB rejects the same
 * path in both $set and $setOnInsert), stamps updatedBy, and on upsert stamps createdBy and
 * isDeleted=false for the inserted document. Explicit values in the update are kept.
 */
export function stampUpdate(update: unknown, actor: unknown, upsert: boolean): Doc {
  if (!isObject(update)) throw new Error('Pipeline or replacement updates are not supported.');
  const out: Doc = {};
  for (const [op, value] of Object.entries(update))
    out[op] = isObject(value) ? { ...value } : value;
  if (!Object.keys(out).some((k) => k.startsWith('$')))
    throw new Error('Updates must use update operators.');
  for (const op of ['$set', '$setOnInsert']) {
    const value = out[op];
    if (!isObject(value)) continue;
    delete value.createdAt;
    delete value.updatedAt;
    if (!Object.keys(value).length) delete out[op];
  }
  const set = isObject(out.$set) ? out.$set : {};
  if (
    !has(set, 'updatedBy') &&
    !has(out.$unset, 'updatedBy') &&
    !has(out.$setOnInsert, 'updatedBy')
  )
    set.updatedBy = actor;
  out.$set = set;
  if (upsert) {
    const insert = isObject(out.$setOnInsert) ? out.$setOnInsert : {};
    if (!has(set, 'createdBy') && !has(insert, 'createdBy')) insert.createdBy = actor;
    if (!has(set, 'isDeleted') && !has(insert, 'isDeleted')) insert.isDeleted = false;
    out.$setOnInsert = insert;
  }
  return out;
}

export const softDeleteUpdate = (actor: unknown) => ({
  $set: { isDeleted: true, updatedBy: actor },
});
