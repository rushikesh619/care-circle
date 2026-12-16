import type { EntityId, FileDescriptor } from './domain-types.mts';
import { createObjectStore } from './vault-object-store.mts';
import { qaVaultConfig } from './config.mts';
import {
  S3Client,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { createConnection } from 'node:net';
import { ensure, Fault } from './rules.mts';
import { activeScanner, scanStateFor } from './vault-scanner.mts';
const qa = qaVaultConfig();
const enabled = qa !== null || process.env.VAULT_ENABLED === 'true';
const Bucket = qa?.bucket ?? process.env.VAULT_BUCKET,
  region = qa?.region ?? process.env.AWS_REGION;
let client: S3Client | undefined,
  checkedUntil = 0;
export const vaultEnabled = () => enabled && !!Bucket && !!region;
const opts = () => ({ abortSignal: AbortSignal.timeout(60000) });
export function assertPrivateBucket(
  status: string | undefined,
  b:
    | {
        BlockPublicAcls?: boolean;
        IgnorePublicAcls?: boolean;
        BlockPublicPolicy?: boolean;
        RestrictPublicBuckets?: boolean;
      }
    | undefined,
) {
  ensure(
    status === 'Enabled' &&
      b?.BlockPublicAcls &&
      b.IgnorePublicAcls &&
      b.BlockPublicPolicy &&
      b.RestrictPublicBuckets,
    503,
    'VAULT_BUCKET_UNSAFE',
  );
}
export async function storage() {
  ensure(vaultEnabled(), 503, 'VAULT_NOT_CONFIGURED');
  if (!client)
    client = new S3Client({
      region,
      maxAttempts: 2,
      ...(qa?.endpoint
        ? {
            endpoint: qa.endpoint,
            forcePathStyle: true,
            credentials: { accessKeyId: 'qa-only', secretAccessKey: 'fictional-local-only' },
          }
        : {}),
    });
  if (Date.now() > checkedUntil) {
    const v = await client.send(new GetBucketVersioningCommand({ Bucket }), opts());
    const p = await client.send(new GetPublicAccessBlockCommand({ Bucket }), opts());
    assertPrivateBucket(v.Status, p.PublicAccessBlockConfiguration);
    checkedUntil = Date.now() + 60000;
  }
  return client;
}
type StagedUpload = FileDescriptor & { _id: EntityId; expiresAt: Date; stagingKey: string };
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
const scanner = activeScanner();
// Pilot policy: no antivirus pass; every other validation in the object store still runs.
const skipScan = async () => {};
const objects = createObjectStore(
  Bucket ?? '',
  storage,
  scanner === 'none' ? skipScan : scan,
  scanStateFor(scanner),
);
export const { validateObject, content, exists, removeVersion, removeUploadVersions } = objects;
