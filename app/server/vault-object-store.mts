import { Readable } from 'node:stream';
import {
  type S3Client,
  GetObjectCommand,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { idText, isRecord, type EntityId, type FileDescriptor } from './domain-types.mts';
import { ensure, Fault } from './rules.mts';
import { inspectBytes, MAX_FILE } from './vault-rules.mts';

type StagedUpload = FileDescriptor & { _id: EntityId; expiresAt: Date; stagingKey: string };
type StoredFile = FileDescriptor & { objectKey: string; objectVersion: string };
const opts = () => ({ abortSignal: AbortSignal.timeout(60000) });
async function readExact(
  c: S3Client,
  Bucket: string,
  key: string,
  version: string | null,
  size: number,
) {
  const r = await c.send(
    new GetObjectCommand({ Bucket, Key: key, ...(version ? { VersionId: version } : {}) }),
    opts(),
  );
  if (!r.VersionId || r.VersionId === 'null' || r.ContentLength !== size || size > MAX_FILE) {
    if (r.Body instanceof Readable) r.Body.destroy();
    throw new Fault(422, 'FILE_SIZE_MISMATCH');
  }
  if (version && r.VersionId !== version) {
    if (r.Body instanceof Readable) r.Body.destroy();
    throw new Fault(503, 'VAULT_OBJECT_REFERENCE_INVALID');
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

export function createObjectStore(
  Bucket: string,
  getClient: () => Promise<S3Client>,
  scan: (bytes: Buffer) => Promise<void>,
  scanState: 'CLEAN' | 'NOT_SCANNED' = 'CLEAN',
) {
  async function validateObject(u: StagedUpload) {
    const c = await getClient();
    let raw;
    try {
      raw = await readExact(c, Bucket, u.stagingKey, null, u.sizeBytes);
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
      const existing = await readExact(c, Bucket, key, null, u.sizeBytes);
      inspectBytes(existing.bytes, u);
      r = { VersionId: existing.version };
    }
    ensure(r.VersionId && r.VersionId !== 'null', 503, 'VAULT_BUCKET_UNSAFE');
    return {
      objectKey: key,
      objectVersion: r.VersionId,
      stagingVersion: raw.version,
      scanState,
    };
  }
  async function content(d: StoredFile) {
    const c = await getClient();
    const r = await readExact(c, Bucket, d.objectKey, d.objectVersion, d.sizeBytes);
    inspectBytes(r.bytes, d);
    return r.bytes;
  }
  async function exists(d: StoredFile) {
    const c = await getClient();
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

  async function removeVersion(key: string, version: string | undefined) {
    ensure(
      typeof key === 'string' &&
        /^(staging|validated)\/[A-Za-z0-9-]+$/.test(key) &&
        version &&
        version !== 'null',
      503,
      'VAULT_OBJECT_REFERENCE_INVALID',
    );
    const c = await getClient();
    await c.send(new DeleteObjectCommand({ Bucket, Key: key, VersionId: version }), opts());
  }
  async function removeUploadVersions(key: string) {
    ensure(
      typeof key === 'string' && /^(staging|validated)\/[A-Za-z0-9-]+$/.test(key),
      503,
      'VAULT_OBJECT_REFERENCE_INVALID',
    );
    const c = await getClient();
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
  return { validateObject, content, exists, removeVersion, removeUploadVersions };
}
