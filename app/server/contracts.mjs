import fs from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { ensure } from './rules.mjs';
const spec = JSON.parse(
  fs.readFileSync(new URL('../../contracts/openapi.json', import.meta.url), 'utf8'),
);
const ajv = new Ajv({ strict: false, allErrors: false });
addFormats(ajv);
const validators = new Map();
function validator(key, schema) {
  if (!validators.has(key))
    validators.set(key, ajv.compile({ ...schema, components: spec.components }));
  return validators.get(key);
}
export function input(path, method, body) {
  const schema = spec.paths[path][method].requestBody.content['application/json'].schema;
  ensure(validator(method + path, schema)(body), 400, 'INVALID_REQUEST');
}
export function output(name, body) {
  ensure(
    validator(name, { $ref: '#/components/schemas/' + name })(body),
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return body;
}
const fields = (schema) => Object.keys(schema.properties || {});
function shape(schema, value) {
  if (value === null || value === undefined) return value;
  if (schema.$ref) return shape(spec.components.schemas[schema.$ref.split('/').at(-1)], value);
  if (schema.oneOf) {
    const chosen = schema.oneOf.find(
      (x) => x.properties?.frequencyType?.const === value.frequencyType,
    );
    return shape(chosen || schema.oneOf[0], value);
  }
  if (schema.anyOf) {
    const chosen = schema.anyOf.find((x) => x.type !== 'null');
    return shape(chosen, value);
  }
  if (schema.type === 'array') return value.map((x) => shape(schema.items, x));
  if (schema.type === 'object') {
    const out = {};
    for (const k of fields(schema)) {
      const v = k === 'id' ? (value.id ?? value._id) : value[k];
      if (v !== undefined) out[k] = shape(schema.properties[k], v);
    }
    return out;
  }
  if (value instanceof Date) return value.toISOString();
  if (value?._bsontype === 'ObjectId') return String(value);
  return value;
}
export function dto(name, value) {
  return output(name, shape(spec.components.schemas[name], value));
}
