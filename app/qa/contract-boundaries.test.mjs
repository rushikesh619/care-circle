import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { input } from '../server/contracts.mts';

const rest = JSON.parse(readFileSync(new URL('../../contracts/openapi.json', import.meta.url)));
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const schemas = rest.components.schemas;
function deref(schema) {
  return schema.$ref ? schemas[schema.$ref.split('/').at(-1)] : schema;
}
function example(raw) {
  const s = deref(raw);
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  if (s.oneOf) return example(s.oneOf[0]);
  if (s.anyOf) return example(s.anyOf[0]);
  if (s.type === 'object')
    return Object.fromEntries((s.required ?? []).map((k) => [k, example(s.properties[k])]));
  if (s.type === 'array') return Array.from({ length: s.minItems ?? 0 }, () => example(s.items));
  if (s.type === 'integer' || s.type === 'number') return s.minimum ?? 1;
  if (s.type === 'boolean') return false;
  if (s.type === 'null') return null;
  if (s.format === 'date-time') return '2026-01-01T08:00:00Z';
  if (s.format === 'date') return '2026-01-01';
  if (s.format === 'uuid') return '11111111-1111-4111-8111-111111111111';
  if (s.format === 'email') return 'qa@example.test';
  if (s.pattern) {
    for (const candidate of [
      '0'.repeat(24),
      '0'.repeat(64),
      '0'.repeat(6),
      'a'.repeat(43),
      '08:00',
      '2026-01-01',
    ]) {
      if (
        new RegExp(s.pattern).test(candidate) &&
        candidate.length >= (s.minLength ?? 0) &&
        candidate.length <= (s.maxLength ?? Infinity)
      )
        return candidate;
    }
  }
  return 'a'.repeat(Math.max(1, s.minLength ?? 1));
}
function rejects(path, method, body) {
  assert.throws(
    () => input(path, method, body),
    (error) => error.status === 400 && error.code === 'INVALID_REQUEST',
  );
}
for (const [path, methods] of Object.entries(rest.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    const raw = op.requestBody?.content?.['application/json']?.schema;
    if (!raw) continue;
    test('QA-SCHEMA ' + op.operationId + ' rejects invalid root type', () => {
      rejects(path, method, null);
      rejects(path, method, []);
    });
    const schema = deref(raw);
    // Complex conditional schemas have a separate root-type test.
    if (schema.type !== 'object' || schema.oneOf || schema.allOf || schema.anyOf) continue;
    const valid = ajv.compile({ ...raw, components: rest.components });
    const seed = example(schema);
    if (!valid(seed)) continue;
    test('QA-BOUNDARY ' + op.operationId + ' schema equivalence and bounds', () => {
      input(path, method, seed);
      for (const k of schema.required ?? []) {
        const missing = { ...seed };
        delete missing[k];
        rejects(path, method, missing);
      }
      if (schema.additionalProperties === false)
        rejects(path, method, { ...seed, qaUnexpected: true });
      for (const [k, rawProp] of Object.entries(schema.properties ?? {})) {
        const p = deref(rawProp);
        const invalid = [];
        if (p.type === 'integer' || p.type === 'number') {
          if (p.minimum !== undefined) invalid.push(p.minimum - 1);
          if (p.maximum !== undefined) invalid.push(p.maximum + 1);
          if (p.type === 'integer') invalid.push(1.5);
        }
        if (p.type === 'string') {
          if (p.minLength > 0) invalid.push('a'.repeat(p.minLength - 1));
          if (p.maxLength !== undefined) invalid.push('a'.repeat(p.maxLength + 1));
          if (p.enum) invalid.push('QA_INVALID_ENUM');
          if (p.format === 'date-time' || p.format === 'date') invalid.push('not-a-date');
        }
        if (p.type === 'boolean') invalid.push('false');
        if (p.type === 'array' && p.maxItems !== undefined)
          invalid.push(Array.from({ length: p.maxItems + 1 }, () => example(p.items)));
        for (const value of invalid) rejects(path, method, { ...seed, [k]: value });
        if (p.type === 'string' && !p.pattern && !p.enum && !p.format) {
          for (const length of [p.minLength, p.maxLength].filter(Number.isInteger)) {
            const body = { ...seed, [k]: 'a'.repeat(length) };
            if (valid(body)) input(path, method, body);
          }
        }
        if ((p.type === 'integer' || p.type === 'number') && !p.enum) {
          for (const value of [p.minimum, p.maximum].filter(Number.isFinite)) {
            const body = { ...seed, [k]: value };
            if (valid(body)) input(path, method, body);
          }
        }
      }
    });
  }
}
