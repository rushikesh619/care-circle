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

for (const [path, method] of [
  ['/groups/{groupId}/medications', 'post'],
  ['/medications/{medId}', 'patch'],
]) {
  test('QA-CONDITIONAL ' + method + ' ' + path + ' all medication frequency branches', () => {
    const base = {
      name: 'Synthetic regimen',
      dosage: 'Example only',
      instructions: 'No clinical instructions',
      source: 'Fixture',
      startAt: '2026-01-01T08:00:00Z',
    };
    const fixed = { ...base, frequencyType: 'FIXED_TIMES', fixedTimes: ['00:00', '23:59'] };
    const interval = { ...base, frequencyType: 'INTERVAL_HOURS', intervalHours: 1 };
    const prn = { ...base, frequencyType: 'PRN', minIntervalHours: 1 };
    for (const row of [
      fixed,
      interval,
      { ...interval, intervalHours: 168 },
      prn,
      { ...prn, minIntervalHours: 168 },
    ])
      input(path, method, row);
    for (const row of [
      { ...fixed, fixedTimes: [] },
      { ...fixed, fixedTimes: ['24:00'] },
      { ...fixed, fixedTimes: ['08:00', '08:00'] },
      { ...fixed, intervalHours: 1 },
      { ...interval, intervalHours: 0 },
      { ...interval, intervalHours: 169 },
      { ...prn, minIntervalHours: 0 },
      { ...prn, minIntervalHours: 169 },
      { ...prn, frequencyType: 'UNKNOWN' },
    ])
      rejects(path, method, row);
  });
}
test('QA-CONDITIONAL an invitation takes no address, one, or a list', () => {
  const path = '/groups/{groupId}/invites',
    body = { role: 'CAREGIVER', relationLabel: 'Synthetic', maxUses: 1 },
    addresses = (n) => Array.from({ length: n }, (_, i) => 'qa' + i + '@example.test');
  // A code to share needs no address, for one use or several (REST 2.23.0).
  input(path, 'post', body);
  input(path, 'post', { ...body, maxUses: 2 });
  input(path, 'post', { ...body, maxUses: 10 });
  rejects(path, 'post', { ...body, maxUses: 11 });
  input(path, 'post', { ...body, intendedIdentifier: 'qa@example.test' });
  input(path, 'post', { ...body, emails: addresses(1) });
  // 50 is the size of one request, not a limit on how many people a circle invites.
  input(path, 'post', { ...body, emails: addresses(50) });
  rejects(path, 'post', { ...body, emails: addresses(51) });
  rejects(path, 'post', { ...body, emails: [] });
  rejects(path, 'post', { ...body, emails: 'qa@example.test' });
  rejects(path, 'post', { ...body, emails: ['a'] });
  rejects(path, 'post', { ...body, emails: [7] });
  rejects(path, 'post', { ...body, emailAddresses: addresses(1) });
});
test('QA-CONDITIONAL decline requires reason', () => {
  const path = '/tasks/{taskId}/respond';
  input(path, 'post', { assignmentVersion: 1, action: 'ACCEPT' });
  rejects(path, 'post', { assignmentVersion: 1, action: 'DECLINE' });
  input(path, 'post', {
    assignmentVersion: 1,
    action: 'DECLINE',
    declineReason: 'Synthetic reason',
  });
});
for (const path of ['/medication-logs/{logId}/ack', '/medication-logs/{logId}/correct']) {
  test('QA-CONDITIONAL ' + path + ' skipped dose requires reason', () => {
    const body = {
      actedAt: '2026-01-01T08:00:00Z',
      ...(path.endsWith('/correct') ? { reason: 'Synthetic correction' } : {}),
    };
    input(path, 'post', { ...body, status: 'TAKEN' });
    rejects(path, 'post', { ...body, status: 'SKIPPED' });
    input(path, 'post', { ...body, status: 'SKIPPED', skipReason: 'Synthetic reason' });
  });
}
