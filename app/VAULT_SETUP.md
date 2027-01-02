# Synthetic vault setup (Windows development)

Do not upload real clinical records. Existing Atlas settings and login accounts are unchanged. The vault is disabled unless explicitly enabled. Run via Vite at http://127.0.0.1:5173; built frontend CSP/deployment configuration for cross-origin uploads is a separate release gate.

## 1. Private S3 bucket

Create a dedicated general-purpose AWS S3 bucket in your chosen region, in an isolated test account/bucket. Review costs (storage, versions and requests are billed separately). Enable all four Block Public Access settings, bucket versioning, default SSE-S3 encryption, bucket owner enforced object ownership; no public policy or ACL. Require TLS. Never configure blanket expiry on the validated/ prefix.

In Permissions > Cross-origin resource sharing use:

```json
[
  {
    "AllowedOrigins": ["http://127.0.0.1:5173"],
    "AllowedMethods": ["POST"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag", "x-amz-version-id"],
    "MaxAgeSeconds": 300
  }
]
```

Use a dedicated least-privilege AWS identity/profile, not root credentials or a broad admin policy. App requires s3:GetBucketVersioning and s3:GetBucketPublicAccessBlock on bucket; s3:PutObject, s3:GetObject, s3:GetObjectVersion only on staging/_ and validated/_ objects. Cleanup additionally needs s3:ListBucketVersions on bucket (prefix-restricted), and s3:DeleteObjectVersion on those object prefixes. Prefer separate restricted cleanup credentials. Review IAM with your administrator; require TLS and deny public grants. Use AWS CLI SSO or local shared AWS profile with temporary credentials. Never put keys in VITE\_ variables, source files, browser storage or chat.

Configure a staging-prefix lifecycle rule to expire current/noncurrent staging versions after a short period (e.g. two days), remove expired delete markers and abort incomplete multipart uploads. Never apply to validated/ files. If cleanup is disabled, archived and orphan validated versions remain and require reviewed cleanup.

## 2. ClamAV

Install Docker Desktop or run a secured local ClamAV daemon with current signatures. PowerShell example:

```powershell
docker run -d --name carecircle-clamav -p 127.0.0.1:3310:3310 clamav/clamav:stable
docker logs carecircle-clamav
```

Wait for signature database load; ensure StreamMaxLength and relevant scan limits cover 15 MiB with decompression protections. Never expose clamd TCP 3310 publicly. Scanner errors/timeouts/malware fail closed. Signature inspection is not full safe-format parsing; staging is intentionally download-only. Production requires hardened parsing, sandboxing and scanner policy verification.

## 3. Backend configuration

Add to app/.env without replacing existing Mongo or JWT settings:

```dotenv
VAULT_ENABLED=true
AWS_REGION=YOUR_BUCKET_REGION
VAULT_BUCKET=YOUR_PRIVATE_BUCKET_NAME
VAULT_CLAMD_PORT=3310
VAULT_CLEANUP_ENABLED=false
```

If using a shared AWS profile, set it in the backend and worker PowerShell terminals:

```powershell
$env:AWS_PROFILE="carecircle-dev"
```

From app/ run npm install, restart API, Vite and worker. Open Vault; test a small fictional PDF/image upload, download, role sharing, timeline, archive/restore and linked evidence. Test mismatched checksum, oversized file, missing scanner and access denial. No live AWS credentials are supplied.

## 4. Retention

Archive hides content immediately. Restore allowed before 30 days only if exact version exists. Optional cleanup runs in existing worker when VAULT_CLEANUP_ENABLED=true. Worker claims eligible archived legalHold=false rows before deleting exact object version and records a tombstone/audit. Expired staging and uncommitted validated keys are cleaned after a one-hour safety delay. Upload metadata TTL begins only after cleanup. Keep disabled until isolated bucket, IAM, lifecycle and legal-hold policy verified. Legal hold administration, purge integration verification and production privacy approval remain pending. Failed cleanup retried in later passes; monitor logs/storage.

References: https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html ; https://docs.aws.amazon.com/AmazonS3/latest/developerguide/RESTObjectPOST.html ; https://docs.clamav.net/manual/Installing/Docker.html ; https://docs.clamav.net/manual/Usage/ClamdProtocol.html .

## 5. Hosted pilot on Render (no ClamAV)

The free Render instance has 512 MB of memory, too little for ClamAV, so the pilot runs the
vault without antivirus by explicit opt-in. Size, SHA-256 checksum, file-signature, private
versioned bucket and download-only checks still apply. Files are stored as `NOT_SCANNED`, the
upload form shows a notice, and they stay hidden if ClamAV scanning is turned back on.

1. Bucket: keep versioning, all four Block Public Access settings and SSE-S3 (the app refuses to
   start uploads otherwise, `VAULT_BUCKET_UNSAFE`). Replace the CORS `AllowedOrigins` with the
   exact pilot origin, for example `["https://care-circle-pilot.onrender.com"]`.
2. IAM: create a dedicated IAM user for the pilot with only the permissions in section 1 and an
   access key. Render has no AWS role integration, so the key goes in environment variables.
3. Render environment, then a manual deploy:

```dotenv
VAULT_ENABLED=true
AWS_REGION=YOUR_BUCKET_REGION
VAULT_BUCKET=YOUR_PRIVATE_BUCKET_NAME
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
VAULT_SCANNER=none
```

Keep `VAULT_CLEANUP_ENABLED=false`: the pilot has no worker. The startup log shows
`Startup: vault enabled WITHOUT virus scanning (synthetic pilot policy)`. The browser uploads
directly to the bucket; the Content-Security-Policy already allows only that bucket's HTTPS
endpoints.
