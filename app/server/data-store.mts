// Mongoose-backed data layer for every collection. connect() hands out a database whose
// collection() returns an audited collection: the driver methods the server uses run through a
// Mongoose model with timestamps, stamp createdBy/updatedBy from the request actor, and exclude
// soft-deleted documents; deletes become `isDeleted: true` updates. Call sites keep the native
// driver API and types. Methods the server does not use (indexes, aggregate, bulk writes) pass
// straight to the native collection and are not audited.
import mongoose from 'mongoose';
import type { ClientSession, Collection, Db, Document } from 'mongodb';
import { notDeleted, softDeleteUpdate, stampInsert, stampUpdate } from './audit-fields.mts';
import { currentActor } from './request-context.mts';

type Options = Record<string, unknown> & { session?: ClientSession };
type Exec<T> = { exec(): Promise<T>; cursor(): AsyncIterable<unknown> };
// Structural view of the Mongoose model methods used here; results are plain (lean) documents.
type AuditedModel = {
  findOne(filter: object, projection: unknown, options: Options): Exec<unknown>;
  find(filter: object, projection: unknown, options: Options): Exec<unknown[]>;
  findOneAndUpdate(filter: object, update: object, options: Options): Exec<unknown>;
  updateOne(filter: object, update: object, options: Options): Exec<unknown>;
  updateMany(filter: object, update: object, options: Options): Exec<unknown>;
  countDocuments(filter: object, options: Options): Exec<number>;
  insertMany(docs: object[], options: Options): Promise<unknown>;
};

function schemaFor(name: string) {
  return new mongoose.Schema(
    {
      _id: { type: mongoose.Schema.Types.Mixed },
      isDeleted: { type: Boolean, default: false },
      createdBy: { type: mongoose.Schema.Types.Mixed },
      updatedBy: { type: mongoose.Schema.Types.Mixed },
    },
    {
      collection: name,
      timestamps: true,
      strict: false,
      strictQuery: false,
      minimize: false,
      versionKey: false,
      id: false,
      autoIndex: false,
      autoCreate: false,
    },
  );
}

/** One Mongoose model per collection, registered on first use. */
export function modelFor(name: string): AuditedModel {
  if (!/^[a-z][a-z_]{0,63}$/.test(name)) throw new Error('Unsupported collection name.');
  // Mongoose models satisfy the structural view above; results are read as plain documents.
  return mongoose.models[name] ?? mongoose.model(name, schemaFor(name), name);
}

// Driver-style options to Mongoose: projection is a separate argument, results are always plain
// documents, and includeResultMetadata (only ever false here) is dropped.
const lean = (options: Options | undefined) => {
  const { projection, includeResultMetadata: _ignored, ...rest } = options ?? {};
  const options_: Options = { lean: true };
  for (const [key, value] of Object.entries(rest)) if (value !== undefined) options_[key] = value;
  return { projection: projection ?? null, options: options_ };
};

function auditedCollection(native: Collection, name: string, includeDeleted: boolean) {
  const model = modelFor(name);
  const scope = (filter: object | undefined) =>
    includeDeleted ? { ...filter } : notDeleted(filter);
  const methods: Record<string, unknown> = {
    async findOne(filter?: object, options?: Options) {
      const { projection, options: o } = lean(options);
      return model.findOne(scope(filter), projection, o).exec();
    },
    find(filter?: object, options?: Options) {
      const { projection, options: o } = lean(options);
      let sort: unknown = o.sort,
        limit: unknown = o.limit;
      const query = () =>
        model.find(scope(filter), projection, {
          ...o,
          ...(sort === undefined ? {} : { sort }),
          ...(limit === undefined ? {} : { limit }),
        });
      const cursor = {
        sort(spec: unknown) {
          sort = spec;
          return cursor;
        },
        limit(n: unknown) {
          limit = n;
          return cursor;
        },
        toArray: () => query().exec(),
        [Symbol.asyncIterator]: () => query().cursor()[Symbol.asyncIterator](),
      };
      return cursor;
    },
    async findOneAndUpdate(filter: object, update: object, options?: Options) {
      const { projection, options: o } = lean(options);
      const upsert = o.upsert === true;
      return model
        .findOneAndUpdate(scope(filter), stampUpdate(update, currentActor(), upsert), {
          ...o,
          ...(projection ? { projection } : {}),
        })
        .exec();
    },
    async updateOne(filter: object, update: object, options?: Options) {
      return model
        .updateOne(scope(filter), stampUpdate(update, currentActor(), options?.upsert === true), {
          ...options,
        })
        .exec();
    },
    async updateMany(filter: object, update: object, options?: Options) {
      return model
        .updateMany(scope(filter), stampUpdate(update, currentActor(), options?.upsert === true), {
          ...options,
        })
        .exec();
    },
    async countDocuments(filter?: object, options?: Options) {
      return model.countDocuments(scope(filter), { ...options }).exec();
    },
    async insertOne(doc: Record<string, unknown>, options?: Options) {
      const stamped = stampInsert(doc, currentActor(), () => new mongoose.Types.ObjectId());
      await model.insertMany([stamped], { ...options });
      return { acknowledged: true, insertedId: stamped._id };
    },
    async deleteOne(filter: object, options?: Options) {
      const r = await model
        .updateOne(scope(filter), softDeleteUpdate(currentActor()), {
          ...options,
        })
        .exec();
      return { acknowledged: true, deletedCount: modifiedCount(r) };
    },
    async deleteMany(filter: object, options?: Options) {
      const r = await model
        .updateMany(scope(filter), softDeleteUpdate(currentActor()), {
          ...options,
        })
        .exec();
      return { acknowledged: true, deletedCount: modifiedCount(r) };
    },
  };
  return new Proxy(native, {
    get(target, prop, receiver) {
      if (prop === auditedSource) return { native: target, name };
      if (typeof prop === 'string' && Object.hasOwn(methods, prop)) return methods[prop];
      return passthrough(target, Reflect.get(target, prop, receiver));
    },
  });
}

const modifiedCount = (r: unknown) =>
  typeof r === 'object' && r !== null && 'modifiedCount' in r && typeof r.modifiedCount === 'number'
    ? r.modifiedCount
    : 0;

const auditedSource = Symbol('auditedSource');

/** Unaudited members of the native object, with methods bound to it. */
function passthrough(target: object, value: unknown): unknown {
  if (typeof value !== 'function') return value;
  return (...args: unknown[]): unknown => Reflect.apply(value, target, args) as unknown;
}

/** The database handle used by the application: collections are audited and soft-delete aware. */
export function auditedDatabase(db: Db): Db {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'collection')
        return (name: string) => auditedCollection(target.collection(name), name, false);
      return passthrough(target, Reflect.get(target, prop, receiver));
    },
  });
}

/**
 * Same collection, including soft-deleted documents: for the few cases that must see them, such
 * as reusing a deleted record whose unique key would otherwise block a new insert.
 */
export function includingDeleted<T extends Document>(collection: Collection<T>): Collection<T> {
  const source: unknown = Reflect.get(collection, auditedSource);
  if (
    typeof source !== 'object' ||
    source === null ||
    !('native' in source) ||
    !('name' in source) ||
    typeof source.name !== 'string'
  )
    throw new Error('includingDeleted requires an audited collection.');
  const native = source.native as Collection;
  return auditedCollection(native, source.name, true) as unknown as Collection<T>;
}
