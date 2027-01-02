// Mongoose-backed data layer for every collection. connect() hands out a database whose
// collection() returns an audited collection with the native driver API and types:
// - writes (insertOne, updateOne, updateMany, findOneAndUpdate) run through one Mongoose model per
//   collection, so schema timestamps own createdAt/updatedAt; createdBy/updatedBy come from the
//   request actor and inserts start with isDeleted: false;
// - aggregation-pipeline updates, which Mongoose timestamps do not cover, use the native driver
//   with a final stage stamping updatedAt (server clock) and updatedBy;
// - reads (findOne, find, countDocuments) use the native driver, keeping the full cursor API;
// - every read and write excludes soft-deleted documents, and deletes become isDeleted: true.
// Methods the server does not use (indexes, aggregate, bulk writes) pass through unaudited.
import mongoose from 'mongoose';
import type {
  ClientSession,
  Collection,
  CountDocumentsOptions,
  Db,
  Document,
  FindOneAndUpdateOptions,
  FindOptions,
  UpdateOptions,
} from 'mongodb';
import {
  notDeleted,
  softDeleteUpdate,
  stampInsert,
  stampPipeline,
  stampUpdate,
} from './audit-fields.mts';
import { currentActor } from './request-context.mts';

type Exec<T> = { exec(): Promise<T> };
// Structural view of the Mongoose model methods used here; results are plain (lean) documents.
type AuditedModel = {
  findOneAndUpdate(filter: object, update: object, options: object): Exec<unknown>;
  updateOne(filter: object, update: object, options: object): Exec<unknown>;
  updateMany(filter: object, update: object, options: object): Exec<unknown>;
  insertMany(docs: object[], options: object): Promise<unknown>;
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
  return mongoose.models[name] ?? mongoose.model(name, schemaFor(name), name);
}

/** Driver-style write options for Mongoose: plain (lean) results, projection kept. */
function writeOptions(options: object | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { lean: true };
  for (const [key, value] of Object.entries(options ?? {}))
    if (value !== undefined && key !== 'includeResultMetadata') out[key] = value;
  return out;
}
const upserting = (options: { upsert?: boolean } | undefined) => options?.upsert === true;
const session = (options: { session?: ClientSession } | undefined) =>
  options?.session ? { session: options.session } : {};

function auditedCollection(native: Collection, name: string, includeDeleted: boolean) {
  const model = modelFor(name);
  const scope = (filter: object | undefined) =>
    includeDeleted ? { ...filter } : notDeleted(filter);
  const methods: Record<string, unknown> = {
    findOne: (filter?: object, options?: FindOptions) => native.findOne(scope(filter), options),
    find: (filter?: object, options?: FindOptions) => native.find(scope(filter), options),
    countDocuments: (filter?: object, options?: CountDocumentsOptions) =>
      native.countDocuments(scope(filter), options),
    async findOneAndUpdate(filter: object, update: object, options?: FindOneAndUpdateOptions) {
      if (Array.isArray(update))
        return native.findOneAndUpdate(
          scope(filter),
          stampPipeline(update, currentActor()),
          options ?? {},
        );
      return model
        .findOneAndUpdate(
          scope(filter),
          stampUpdate(update, currentActor(), upserting(options)),
          writeOptions(options),
        )
        .exec();
    },
    async updateOne(filter: object, update: object, options?: UpdateOptions) {
      if (Array.isArray(update))
        return native.updateOne(scope(filter), stampPipeline(update, currentActor()), options);
      return model
        .updateOne(
          scope(filter),
          stampUpdate(update, currentActor(), upserting(options)),
          writeOptions(options),
        )
        .exec();
    },
    async updateMany(filter: object, update: object, options?: UpdateOptions) {
      if (Array.isArray(update))
        return native.updateMany(scope(filter), stampPipeline(update, currentActor()), options);
      return model
        .updateMany(
          scope(filter),
          stampUpdate(update, currentActor(), upserting(options)),
          writeOptions(options),
        )
        .exec();
    },
    async insertOne(doc: Record<string, unknown>, options?: { session?: ClientSession }) {
      const stamped = stampInsert(doc, currentActor(), () => new mongoose.Types.ObjectId());
      await model.insertMany([stamped], session(options));
      return { acknowledged: true, insertedId: stamped._id };
    },
    async deleteOne(filter: object, options?: { session?: ClientSession }) {
      const r = await model
        .updateOne(scope(filter), softDeleteUpdate(currentActor()), session(options))
        .exec();
      return { acknowledged: true, deletedCount: modifiedCount(r) };
    },
    async deleteMany(filter: object, options?: { session?: ClientSession }) {
      const r = await model
        .updateMany(scope(filter), softDeleteUpdate(currentActor()), session(options))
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
