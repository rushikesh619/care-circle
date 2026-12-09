import { Readable } from 'node:stream';
import { idText, isRecord, type EntityId, type FileDescriptor } from './domain-types.mts';
import {
  S3Client,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
  GetObjectCommand,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { createConnection } from 'node:net';
import { ensure, Fault } from './rules.mts';
import { inspectBytes, MAX_FILE } from './vault-rules.mts';
const enabled = process.env.VAULT_ENABLED === 'true';
const Bucket = process.env.VAULT_BUCKET,
  region = process.env.AWS_REGION;
let client: S3Client | undefined,
  checkedUntil = 0;
export const vaultEnabled = () => enabled && !!Bucket && !!region;
const opts = () => ({ abortSignal: AbortSignal.timeout(60000) });
export async function storage() {
  ensure(vaultEnabled(), 503, 'VAULT_NOT_CONFIGURED');
  if (!client) client = new S3Client({ region, maxAttempts: 2 });
  if (Date.now() > checkedUntil) {
    const v = await client.send(new GetBucketVersioningCommand({ Bucket }), opts());
    const p = await client.send(new GetPublicAccessBlockCommand({ Bucket }), opts());
    const b = p.PublicAccessBlockConfiguration;
    ensure(
      v.Status === 'Enabled' &&
        b?.BlockPublicAcls &&
        b.IgnorePublicAcls &&
        b.BlockPublicPolicy &&
        b.RestrictPublicBuckets,
      503,
      'VAULT_BUCKET_UNSAFE',
    );
    checkedUntil = Date.now() + 60000;
  }
  return client;
}
type StagedUpload = FileDescriptor & { _id: EntityId; expiresAt: Date; stagingKey: string };
type StoredFile = FileDescriptor & { objectKey: string; objectVersion: string };
export async function presign(u: StagedUpload) {
  ensure(Bucket, 503, 'VAULT_NOT_CONFIGURED');
  const c = await storage(),
    seconds = Math.floor((+u.expiresAt - Date.now()) / 1000);
  ensure(seconds > 0, 410, 'UPLOAD_EXPIRED');
  const checksum = Buffer.from(u.checksum, 'hex').toString('base64');
  const fields = {
    'Content-Type': u.mimeType,
    'x-amz-checksum-algorithm': 'SHA256',
    'x-amz-checksum-sha256': checksum,
    'x-amz-server-side-encryption': 'AES256',
  };
  return createPresignedPost(c, {
    Bucket,
    Key: u.stagingKey,
    Expires: Math.min(300, seconds),
    Fields: fields,
    Conditions: [
      ['content-length-range', u.sizeBytes, u.sizeBytes],
      ...Object.entries(fields).map(([k, v]) => ({ [k]: v })),
    ],
  });
}
// Local ClamAV daemon, fail closed on timeout, size limit, errors or non-clean response.
export async function scan(bytes: Buffer): Promise<void> {
  const response = await new Promise<string>((resolve, reject) => {
    const port = Number(process.env.VAULT_CLAMD_PORT || 3310);
    const s = createConnection({ host: '127.0.0.1', port });
    let result = '',
      settled = false;
    const timer = setTimeout(() => finish(new Fault(503, 'FILE_SCANNER_UNAVAILABLE')), 60000);
    function finish(error: Error | null, value?: string) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      s.destroy();
      if (error) reject(error);
      else resolve(value ?? '');
    }
    s.on('error', () => finish(new Fault(503, 'FILE_SCANNER_UNAVAILABLE')));
    s.on('close', () => finish(new Fault(503, 'FILE_SCANNER_UNAVAILABLE')));
    s.on('data', (chunk) => {
      result += chunk.toString('utf8');
      if (result.length > 4096) return finish(new Fault(503, 'FILE_SCANNER_UNAVAILABLE'));
      if (result.includes('\0')) finish(null, result.split('\0')[0]);
    });
    s.on('connect', () => {
      s.write('zINSTREAM\0');
      for (let offset = 0; offset < bytes.length; offset += 65536) {
        const chunk = bytes.subarray(offset, offset + 65536),
          len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        s.write(len);
        s.write(chunk);
      }
      s.write(Buffer.alloc(4));
    });
  });
  if (response === 'stream: OK') return;
  if (response.endsWith(' FOUND')) throw new Fault(422, 'FILE_REJECTED');
  throw new Fault(503, 'FILE_SCANNER_UNAVAILABLE');
}
async function readExact(c: S3Client, key: string, version: string | null, size: number) {
  const r = await c.send(
    new GetObjectCommand({ Bucket, Key: key, ...(version ? { VersionId: version } : {}) }),
    opts(),
  );
  if (!r.VersionId || r.VersionId === 'null' || r.ContentLength !== size || size > MAX_FILE) {
    if (r.Body instanceof Readable) r.Body.destroy();
    throw new Fault(422, 'FILE_SIZE_MISMATCH');
  }
  ensure(r.Body instanceof Readable, 503, 'DEPENDENCY_UNAVAILABLE');
  const body = r.Body;
  const chunks: Buffer[] = [];
  let length = 0;
  const parts: AsyncIterable<unknown> = body;
  for await (const part of parts) {
    ensure(part instanceof Uint8Array, 503, 'DEPENDENCY_UNAVAILABLE');
    const chunk = Buffer.from(part);
    length += chunk.length;
    if (length > size) {
      body.destroy();
      throw new Fault(422, 'FILE_SIZE_MISMATCH');
    }
    chunks.push(chunk);
  }
  ensure(length === size, 422, 'FILE_SIZE_MISMATCH');
  return { bytes: Buffer.concat(chunks), version: r.VersionId };
}
export async function validateObject(u: StagedUpload) {
  const c = await storage();
  let raw;
  try {
    raw = await readExact(c, u.stagingKey, null, u.sizeBytes);
  } catch (e) {
    if (e instanceof Error && e.name === 'NoSuchKey') throw new Fault(409, 'UPLOAD_NOT_RECEIVED');
    throw e;
  }
  inspectBytes(raw.bytes, u);
  await scan(raw.bytes);
  // Deterministic per-upload key, create-only writes; retries reuse a matching exact version.
  const key = 'validated/' + idText(u._id);
  let r;
  try {
    r = await c.send(
      new PutObjectCommand({
        Bucket,
        Key: key,
        Body: raw.bytes,
        ContentLength: u.sizeBytes,
        ContentType: u.mimeType,
        ChecksumSHA256: Buffer.from(u.checksum, 'hex').toString('base64'),
        ServerSideEncryption: 'AES256',
        IfNoneMatch: '*',
      }),
      opts(),
    );
  } catch (e) {
    if (!isRecord(e) || !isRecord(e.$metadata) || e.$metadata.httpStatusCode !== 412) throw e;
    const existing = await readExact(c, key, null, u.sizeBytes);
    inspectBytes(existing.bytes, u);
    r = { VersionId: existing.version };
  }
  ensure(r.VersionId && r.VersionId !== 'null', 503, 'VAULT_BUCKET_UNSAFE');
  return {
    objectKey: key,
    objectVersion: r.VersionId,
    stagingVersion: raw.version,
    scanState: 'CLEAN',
  };
}
export async function content(d: StoredFile) {
  const c = await storage();
  const r = await readExact(c, d.objectKey, d.objectVersion, d.sizeBytes);
  inspectBytes(r.bytes, d);
  return r.bytes;
}
export async function exists(d: StoredFile) {
  const c = await storage();
  try {
    const r = await c.send(
      new HeadObjectCommand({ Bucket, Key: d.objectKey, VersionId: d.objectVersion }),
      opts(),
    );
    return r.VersionId === d.objectVersion && r.ContentLength === d.sizeBytes;
  } catch (e) {
    if (isRecord(e) && isRecord(e.$metadata) && e.$metadata.httpStatusCode === 404) return false;
    throw e;
  }
}

export async function removeVersion(key: string, version: string | undefined) {
  ensure(
    typeof key === 'string' &&
      /^(staging|validated)\/[A-Za-z0-9-]+$/.test(key) &&
      version &&
      version !== 'null',
    503,
    'VAULT_OBJECT_REFERENCE_INVALID',
  );
  const c = await storage();
  await c.send(new DeleteObjectCommand({ Bucket, Key: key, VersionId: version }), opts());
}
export async function removeUploadVersions(key: string) {
  ensure(
    typeof key === 'string' && /^(staging|validated)\/[A-Za-z0-9-]+$/.test(key),
    503,
    'VAULT_OBJECT_REFERENCE_INVALID',
  );
  const c = await storage();
  let KeyMarker: string | undefined, VersionIdMarker: string | undefined;
  do {
    const page = await c.send(
      new ListObjectVersionsCommand({
        Bucket,
        Prefix: key,
        KeyMarker,
        VersionIdMarker,
        MaxKeys: 100,
      }),
      opts(),
    );
    for (const row of [...(page.Versions || []), ...(page.DeleteMarkers || [])])
      if (row.Key === key) await removeVersion(key, row.VersionId);
    if (!page.IsTruncated) break;
    KeyMarker = page.NextKeyMarker;
    VersionIdMarker = page.NextVersionIdMarker;
    ensure(KeyMarker, 503, 'VAULT_CLEANUP_INCOMPLETE');
  } while (KeyMarker);
}
