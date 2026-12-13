import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { output } from '../server/contracts.mts';
import { baseUrl } from './fixtures.mjs';
import { qaVaultConfig } from '../server/config.mts';

export const config = qaVaultConfig();
if (!config) throw new Error('Run the vault HTTP suite only through qa:full.');
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
  'base64',
);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export async function api(path, actor, { method = 'GET', body, version, key = randomUUID() } = {}) {
  const response = await fetch(baseUrl() + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(75000),
    headers: {
      Origin: baseUrl(),
      Authorization: 'Bearer ' + actor.token,
      ...(method !== 'GET' ? { 'Idempotency-Key': key } : {}),
      ...(version ? { 'If-Match': '"' + version + '"' } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = response.headers.get('content-type')?.includes('application/json')
    ? await response.json()
    : Buffer.from(await response.arrayBuffer());
  if (response.status >= 400) output('Error', data);
  return { status: response.status, data, headers: response.headers };
}
export function success(r, status, schema) {
  assert.equal(r.status, status);
  return output(schema, r.data);
}
export const prefix = (f) => '/groups/' + f.group + '/documents';
export const uploadBody = (bytes = png) => ({
  fileName: 'synthetic.png',
  mimeType: 'image/png',
  sizeBytes: bytes.length,
  checksum: digest(bytes),
});
export const begin = (f, actor, body = uploadBody(), key = randomUUID()) =>
  api(prefix(f) + '/presign-upload', actor, { method: 'POST', body, key });
export async function upload(u, bytes = png) {
  const url = new URL(u.uploadUrl);
  assert.equal(url.origin, config.endpoint);
  assert.equal(url.pathname.replace(/\/$/, ''), '/' + config.bucket);
  const form = new FormData();
  for (const [key, value] of Object.entries(u.formFields)) form.append(key, value);
  form.append('file', new Blob([bytes], { type: 'image/png' }), 'synthetic.png');
  const response = await fetch(url, {
    method: 'POST',
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, 'Storage POST returned ' + response.status);
}
export const validate = (u, actor, key = randomUUID()) =>
  api('/upload-sessions/' + u.id + '/validate', actor, { method: 'POST', version: u.version, key });
const metadata = (u) => ({
  uploadId: u.id,
  title: 'Synthetic image',
  category: 'OTHER',
  documentDate: '2026-01-01',
  sharedWithCaregivers: false,
});
export const commit = (f, u, actor, key = randomUUID()) =>
  api(prefix(f), actor, { method: 'POST', body: metadata(u), key });
export const share = (path, actor, version, value) =>
  api(path + '/sharing', actor, {
    method: 'PATCH',
    version,
    body: { sharedWithCaregivers: value },
  });
