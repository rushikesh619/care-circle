import fs from 'node:fs';
import mongoose from 'mongoose';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { ValidateFunction } from 'ajv';
import { ensure } from './rules.mts';
import { isRecord } from './domain-types.mts';

function record(value: unknown): Record<string, unknown> {
  ensure(isRecord(value), 503, 'DEPENDENCY_UNAVAILABLE');
  return value;
}
const spec = record(
  JSON.parse(fs.readFileSync(new URL('../../contracts/openapi.json', import.meta.url), 'utf8')),
);
const components = record(spec.components);
const schemas = record(components.schemas);
const paths = record(spec.paths);
const ajv = new Ajv2020({ strict: false, allErrors: false });
addFormats.default(ajv);
const validators = new Map<string, ValidateFunction<unknown>>();
function validator(key: string, schema: Record<string, unknown>): ValidateFunction<unknown> {
  const existing = validators.get(key);
  if (existing) return existing;
  const compiled = ajv.compile<unknown>({ ...schema, components });
  validators.set(key, compiled);
  return compiled;
}
export function input(path: string, method: string, body: unknown): void {
  const operation = record(record(paths[path])[method]);
  const content = record(record(operation.requestBody).content);
  const schema = record(record(content['application/json']).schema);
  ensure(validator(method + path, schema)(body), 400, 'INVALID_REQUEST');
}
export function output<T>(name: string, body: T): T {
  ensure(
    validator(name, { $ref: '#/components/schemas/' + name })(body),
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return body;
}
function shape(schema: Record<string, unknown>, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof schema.$ref === 'string') {
    const key = schema.$ref.split('/').at(-1);
    ensure(key, 503, 'DEPENDENCY_UNAVAILABLE');
    return shape(record(schemas[key]), value);
  }
  if (Array.isArray(schema.oneOf)) {
    const options: unknown[] = schema.oneOf;
    const variants = options.map(record);
    const frequencyType = isRecord(value) ? value.frequencyType : undefined;
    const chosen = variants.find(
      (x) =>
        isRecord(x.properties) &&
        isRecord(x.properties.frequencyType) &&
        x.properties.frequencyType.const === frequencyType,
    );
    return shape(record(chosen || variants[0]), value);
  }
  if (Array.isArray(schema.anyOf)) {
    const options: unknown[] = schema.anyOf;
    const chosen = options.map(record).find((x) => x.type !== 'null');
    return shape(record(chosen), value);
  }
  if (schema.type === 'array') {
    ensure(Array.isArray(value), 503, 'DEPENDENCY_UNAVAILABLE');
    const items: unknown[] = value;
    const child = record(schema.items);
    return items.map((x) => shape(child, x));
  }
  if (schema.type === 'object') {
    const input = record(value);
    const fields = isRecord(schema.properties) ? schema.properties : {};
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(fields)) {
      const v = k === 'id' ? (input.id ?? input._id) : input[k];
      if (v !== undefined) out[k] = shape(record(fields[k]), v);
    }
    return out;
  }
  if (value instanceof Date) return value.toISOString();
  if (value instanceof mongoose.Types.ObjectId) return value.toHexString();
  return value;
}
export function dto(name: string, value: unknown): unknown {
  return output(name, shape(record(schemas[name]), value));
}
