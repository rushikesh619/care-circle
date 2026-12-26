# Full automated synthetic QA

## Current execution policy

Real Atlas and AWS S3 are the default for infrastructure QA. Use `npm run qa:real` with a private
`.env.qa`, or `npm run qa:full` with protected environment variables. The explicitly offline command
is `npm run qa:local`; it alone uses disposable MongoDB and Moto. The historical local-suite details
below describe this opt-in offline mode, not the default execution policy.

Use `npm run qa:target -- --module=atlas` for a single module. Other targets are `atlas-election`, `api`, `auth`,
`recovery`, `vault`, `fixtures`, `browser`, `dast`, `faults`, `redis`, `source-security`,
`mocked-browser`, and `quality`. Each execution gets a unique run identifier. The parallel GitHub
workflow uses a protected `real-qa` environment and accepts a `qa/verify-all` branch or a
`qa/verify-<module>` branch. An exact candidate quality gate runs before the independent matrix.
Failed jobs can be rerun; a revised commit requires the affected targets to be verified again.
Only the explicit acceptance branch or manual dispatch runs the combined regression. Neither the
intermediate preflight nor targeted workflow triggers the full regression.

Performance is DEFERRED by default, including the embedded bounded-load test and all k6 profiles.
The CI workflows force `QA_ENABLE_PERFORMANCE=false`. Concurrency and recovery correctness tests
remain enabled. Real fault tests forward actual TLS traffic via an isolated Linux Toxiproxy and
process-only DNS routes. Atlas provider election remains BLOCKED until a supported tier and
approved provider controls are available. Passing targeted tests is not final acceptance.

Run from app/ with Node 22.18 or newer within major 22, npm, Git, and a running local Docker engine
(Docker Desktop with Linux containers on Windows). Initial downloads require network access and
sufficient disk space. Linux browser installation requires the ability to install OS dependencies.

```powershell
npm run qa:local
```

This one command installs both lockfiles, checks generated contract types, syntax, ESLint, Prettier,
strict types, contract schema/reference integrity, unit tests, coverage, production build, committed
source secret patterns, npm dependency audits, and Playwright on Chromium, mobile Chromium, Firefox
and WebKit. It then starts a new loopback-only Docker MongoDB 8.0 single-member replica set with
temporary storage and a random database/run ID, starts the real built Express/React application,
runs actual HTTP and MongoDB integration tests (including concurrency and bounded load), and runs
real browser workflows against the built app. The MongoDB 8.0 QA image uses a pinned official base
and current OS security updates; see the Phase 1 remediation section. Reports are generated even on failed stages. No
Atlas URI, AWS keys, .env or real patient data are needed or inherited.

The application remains synthetic-only. The QA mode requires NODE_ENV=test, an exact run-bound
127.0.0.1 replica-set URI, and disabled vault/cleanup. Never set these variables in your normal .env.
The usual Atlas configuration checks remain intact. Do not run QA against an existing database.
The harness stops its own API process and removes its uniquely named container on exit. A forced OS
termination may leave a container; identify it using the carecircle.qa label, never remove unrelated
containers. On Windows use Node 22 to avoid the previously observed newer-Node browser installer issue.

## Reports and gates

Open the latest timestamped folder under app/qa-results/ and its index.html. summary.json provides
stage statuses and elapsed times, loaded-module unit coverage metrics and load metrics, with
individual logs, JUnit unit/integration/browser results and run-specific Playwright reports.
latest.json identifies the most recent completed run. FAIL and BLOCKED both produce a nonzero exit code. Dependency audit rejects high/critical
findings. The targeted committed-source pattern check does not expose matching secret text. GitHub
Actions runs the full command separately from the fast quality workflow and uploads its report
artifact even when tests fail. Configure required branch checks in repository settings.

The load test is a repeatable initial smoke budget: 100 requests at concurrency 10, zero errors,
p95 <= 2000 ms on the synthetic fixture; this is not a production SLA, multi-user stress or soak test.
The first CI run measured 48.00% lines, 86.41% branches and 62.14% functions for loaded modules.
Initial regression floors are 47% lines, 85% branches and 60% functions (`test:coverage:gate`).
These are baseline guardrails, not production coverage targets. Existing Node coverage measures
loaded code, not all application or browser execution. The current secret scanner
is targeted and not Git history scanning. Real browser tests use synthetic seeded credentials and
the actual app/API, not mocked responses; the broader cross-browser regression remains mocked.
Live storage, real email/SMS, Redis, BullMQ, Socket.IO, deployment and failover are not tested here.
Manual review, clinical/privacy/security acceptance, external service isolation and the 78-finding
requirements matrix remain required for a production release. A passing command is not authorization
to deploy real patient data.

## Phase 1 security tools (no paid accounts)

Full QA additionally scans a clean local clone of committed HEAD using Gitleaks (all available
Git refs plus committed tree), Semgrep CE with repository-owned offline rules, and Trivy for
high/critical filesystem and MongoDB QA image vulnerabilities. The CI checkout fetches full history.
Uncommitted files and ignored local .env files are not passed to the source scanners. Gitleaks logs
are redacted. The scanners use public container images and report resolved image digests. Trivy
requires network access to download public advisory data. Semgrep uses focused local policies,
not a comprehensive security rule library. ZAP performs an unauthenticated passive baseline scan
only against the verified disposable QA loopback server and writes HTML/JSON evidence. A ZAP
warning or scanner failure blocks the run. On Windows Docker Desktop 4.34+ enable host networking
under Settings / Resources / Network for the ZAP stage; if unsupported, run full QA on Linux CI.
Neither local QA nor CI contacts real Atlas, S3 or SMS providers. Review findings and protect
reports; no findings are automatically waived. No production application image exists yet, so
Trivy image coverage is limited to the pinned MongoDB test image, not a production deployment.

Dependency remediation: the registry audit required Vite 6.4.6, Concurrently 9.2.5, Ajv 8.20.0,
TypeScript ESLint 8.75.0 and Mongoose 9.13.4 (the older Mongoose 8 update still had critical
MongoDB driver findings). Both lockfiles were resolved by npm, without forced audit updates.
Mongoose's major upgrade requires passing the actual application and replica-set regression tests;
no schema migration or live Atlas operation is performed by QA.

### Phase 1 remediation: scanner isolation and hardened MongoDB QA image

Trivy caches now stay inside their disposable scanner containers; a cleanup failure records a
blocked stage without aborting other checks. Gitleaks has six narrowly scoped fingerprint
exceptions for the three confirmed synthetic false positives (history and tree). No broad
file or rule exclusion is used. The pinned official MongoDB 8.0 base contains vulnerable OS
libraries, an unused shell, database CLI tools and gosu. The QA-only Dockerfile patches OS
packages and removes these unused components (including the old entrypoint's bundled
js-yaml helper), runs mongod as UID/GID 999 without elevated
capabilities, and initializes the replica set using the patched application MongoDB driver.
Trivy scans the actual locally built image via a Docker archive, not the unmodified base.
The base digest is pinned; OS security upgrades intentionally track the package repository.
Any remaining high/critical image findings still fail QA. The image and database are disposable;
this is not a production MongoDB deployment image and does not change Atlas data.

### ZAP baseline review policy

Run 49121155374 passed all other stages and reported three actionable security-header categories
(CSP, Permissions-Policy, COEP), plus two informational rules (no-store and SPA detection) and
three low-confidence numeric constants in the public JavaScript bundle. The app now supplies
restrictive CSP, COEP and Permissions-Policy headers including explicit non-API 404 responses.
The ZAP gate preserves the full JSON/HTML report and accepts only the exact reviewed alert
conditions in qa/zap-policy.mjs, including matching static asset evidence for the three constants.
Unreviewed findings, missing reports and scanner execution errors fail. No blanket warning-ignore
flag is used. Swagger remains a separate opt-in development surface; actual S3 upload CORS/CSP
compatibility remains a later live storage acceptance test. Passive DAST is not penetration testing.

The build provenance check (run 49122438217) confirmed that the three flagged decimal values
are PNG chunk identifiers `acTL`, `fcTL` and `fdAT` in `preview-rules.mts` (animated PNG rejection),
not Unix timestamps or user information. The evidence-specific ZAP review retains these observations
in the report and rejects other timestamp evidence.

## Phase 2 — local vault service integration (first increment)

Full QA provisions disposable loopback-only Moto 5.2.5 and digest-pinned ClamAV stable containers,
records their image digests, waits for readiness, runs vault-services.test.mjs and removes the
containers. ClamAV uses bundled signatures for deterministic synthetic tests; this is not a
freshness check for a deployed scanner. The real object storage operations are factored into
an injected-client store; normal server calls still obtain AWS clients via the existing
versioning/public-access guard. The isolated service tests never enable the application's vault
or inherit AWS credentials. They verify real versioned storage, clean and EICAR scan verdicts,
checksum/size/signature rejection, immutable reads, conditional promotion and exact-key cleanup.
The emulator is not evidence of AWS public-access enforcement, presigned POST signatures, IAM, encryption
at rest or real AWS CORS; the actual bucket guard is independently unit-tested. These require
separate controlled AWS acceptance. HTTP vault workflows, database failure injection, Toxiproxy
and exhaustive API cases are later Phase 2 work. The Moto image digest is recorded; the ClamAV image is digest-pinned.
External service images still need separate vulnerability review. No paid services.

Initial targeted CI (49123732560): 87 unit tests and coverage gates passed; five of six local
service tests passed, including actual ClamAV detection of the harmless antivirus test file.
S3Mock 4.12.4 unexpectedly reported a removed exact object version still present. The new
5.2.3 emulator is being evaluated with explicit version ID/list assertions and a stricter
production read check for a mismatched returned version. The deletion assertion remains mandatory.

Follow-up CI (49124005850 and 49124005784) confirmed 88 unit tests and all Phase 1
security gates, but S3Mock 5.2.3 also returned a positive HEAD for an explicitly deleted
version even after the version listing excluded it. The local emulator is replaced by
open-source Moto server 5.2.5 (loopback port 5000). No production AWS behavior is changed.
The mandatory deletion test now requires both HEAD and GET to reject the old version,
while preserving the newer version. This candidate must pass CI before acceptance.

### Phase 2 HTTP vault increment

The full runner keeps the pinned Moto and ClamAV containers alive while the actual Express API
runs. The QA-only vault opt-in requires the existing run-bound MongoDB configuration, loopback
storage/scanner, and disabled normal vault/cleanup settings. The storage guard still checks real
SDK versioning and public-access-block responses; Moto's configured flags are simulation, not AWS
policy enforcement. The API tests submit the actual presigned multipart form over loopback,
validate and commit, check access and sharing, archive/restore, session expiration, stale assignment
and checksum failures. The normal frontend still restricts presigned upload hosts to HTTPS AWS;
this increment is HTTP integration, not real browser upload acceptance. No real AWS calls.

The focused Phase 2 CI now runs the real HTTP suite too, including competing commit requests
and a restore failure after deliberate exact-version deletion in the disposable test bucket.
The full QA command remains the mandatory combined gate.

### Preflight and verified promotion

Before a normal local push run `npm run preflight`; Husky pre-push also runs it.
API-based edits bypass hooks, so use a separate qa/preflight-\* branch. The
Candidate preflight workflow validates the exact committed source without
mutating it; quality, targeted service and full synthetic QA also run on that
branch. Only fast-forward the tested SHA to production-foundation after all
applicable checks pass. A failed candidate stays off the integration branch.
No additional paid service is needed. Server-side branch protection must be
configured separately; local hooks and the workflow alone cannot prevent
arbitrary direct API pushes.

### Phase 2 failure injection

The full QA runner starts a dedicated Docker bridge and authenticated, digest-pinned
Toxiproxy 2.13.0. The HTTP vault suite uses its loopback S3 and scanner proxies.
The fault suite disables each proxy and verifies fail-closed API responses, no
uncommitted document, recovery with the original idempotency key and exact content
retrieval. The proxy control token is generated per run, and the runner removes
only its own containers and network. Targeted CI retains direct local service
coverage; the full QA candidate gate is required for the proxy fault suite.
A separate HTTP integration test temporarily applies a group-specific MongoDB
outbox validator in the disposable database to reject the final event write.
It verifies rollback of the document, upload state, timeline, audit, outbox and
idempotency record, restores the original validator in a finally block, and
retries the commit. No changes to real Atlas schemas or AWS resources.

### Phase 2 MongoDB and network timing tests

The full QA API connects to the disposable MongoDB replica set through a third
Toxiproxy listener, while fixture creation and database assertions use the direct
loopback connection. The suite checks a database outage during login, recovery
without restarting the API, and interruption of a dose acknowledgement followed
by an original-key retry with exactly one persisted dose history, audit, outbox
and idempotency record. This is a single-node replica set network partition
simulation, not a replica election or disaster recovery test.

Additional HTTP scanner tests inject a 300 ms downstream delay and a timeout toxic.
The toxic may close early when ClamAV finishes; the API must fail closed and recover
regardless. A separate deterministic loopback TCP peer receives the real scanner
request and deliberately keeps the connection open without responding. This tests
the unchanged scanner implementation's actual 60-second deadline, bounded rejection
and successful subsequent scan. It is a protocol-level test, not an HTTP deadline
measurement. The tests restore proxy and scanner settings before subsequent suites. The proxy API must reject an unauthenticated request. These tests are
mandatory in full QA; the targeted direct-service workflow remains unchanged.

### Phase 2 external service image security gate

The full QA runner pulls and records the digest of each pinned Moto, ClamAV and
Toxiproxy image, exports the exact local image to a disposable archive, and scans
it using Trivy for high and critical vulnerabilities. Each scan has a separate
JSON log in the QA report. Scanner or export failure blocks the service stack;
findings are not waived. Archive cleanup is mandatory and no Docker socket is
mounted into Trivy. The targeted service workflow remains a functional check;
the full QA gate is required before candidate promotion. This does not establish
production AWS or production container security. Candidate CI evidence is pending.

### External image remediation candidate

The failed image gate found 15 Moto, seven ClamAV and two Toxiproxy HIGH package
findings. The QA-only Dockerfiles in qa/images retain Moto 5.2.5 and the pinned
ClamAV base, patch Alpine packages, upgrade affected Python packages and check
Python dependency compatibility. Toxiproxy 2.13.0 is rebuilt from its versioned
Go module using Go 1.27.5; the scratch runtime contains both rebuilt binaries.
The Go builder uses a version tag, not a digest; package updates are intentional.
Full QA scans each exact run-specific built image before starting services and
removes those images after use. Targeted QA builds the same Moto and ClamAV
recipes and retains the original functional assertions. No production code,
AWS SDK or API behavior changes. Candidate build, scan and functional evidence
are pending; no vulnerability finding is waived.

Remediation follow-up: run 49139665603 confirmed zero HIGH/CRITICAL findings
in rebuilt ClamAV and Toxiproxy, but Moto's exact package-version assertion
failed and Trivy found root runtime users in two Dockerfiles (DS-0002).
The next candidate compares Moto metadata before and after patching the same
pinned base, uses non-root runtime users and ClamAV's upstream unprivileged
entrypoint, and corrects the Prettier layout. Functional and full security
verification remain mandatory; no findings or assertions are waived.

Remediation follow-up (run 49141043041, artifact 16687494183): all three
patched images built; ClamAV, Toxiproxy and filesystem configuration scans
passed. Moto still reported five HIGH findings against older msgpack,
setuptools and urllib3 versions, despite patched installed distributions.
Moto's package version remained 5.2.5.dev0. The pip vendored package inventory
is a suspected additional source (Trivy discussion #11031). The repair candidate
records pip's vendor inventory, uninstalls the unnecessary pip distribution,
asserts that pip is no longer importable and smoke-imports Moto and the runtime
libraries. No scanner exclusions are introduced. Existing functional service
and HTTP tests passed in targeted run 49141043034 (6 and 5 cases), but the
workflow failed formatting and the full service suite was blocked by the
image gate. A separate verification branch checks exact candidate formatting,
preflight and full QA before promotion to the main candidate branch.

Redis foundation increment (candidate, verification pending): container remediation
verified on 6d788ac by runs 49144112009, 49144112091, 49144112123 and 49144112045;
that exact commit was promoted to production-foundation. A01 is partial:
opt-in loopback Redis with node-redis, opaque run-scoped keys and atomic shared
30/minute authentication IP limits. Existing MongoDB identifier counters,
transactional session and membership checks remain authoritative. Redis-enabled
rate limiting fails closed on unavailable Redis; no silent local fallback.
Health reporting and actual disposable Redis integration plus image scanning are
added. Redis persistence, distributed authorization cache/invalidation, real
multi-process HTTP regression and production TLS/ACL remain pending. BullMQ and
Socket.IO remain pending. Related acceptance cases CC-054, CC-065, CC-077, CC-078.
The isolated review workflow generates the npm lock and exact formatting, then
runs preflight and full QA; generated source must be imported and validated
before candidate promotion. Redis is disabled unless explicitly enabled.

## Consolidated QA-first increment

The full runner adds a REST/audit traceability inventory, protected GET authentication tests,
role/assignment and pagination checks, transaction rejection at four write collections and
exactly-once retry, and a scoped BSON backup/restore to a second disposable database. The inventory
explicitly marks incomplete mappings; a passing inventory is not complete coverage. Live browser
QA adds axe WCAG-tagged checks, keyboard navigation, caregiver screen coverage and screenshot
comparison. Workspace screenshots are review artifacts; signed-out baselines must be reviewed and
committed before visual comparison passes. Missing baselines fail rather than silently pass.

Install Grafana k6 OSS 2.4.0 on PATH for local full QA. CI installs the same version. The default
full QA run includes a 30-second authenticated snapshot smoke profile. Manually dispatch the full
QA workflow for load, stress, spike or soak. Soak consists of twelve ten-minute segments with fresh
synthetic fixture sessions, not a continuous multi-user production soak. Initial thresholds remain
zero request errors, all checks passing and p95 at most 2000 ms. These are synthetic targets. No
cloud output or paid service is required. The scoped restore tests data round-trip, not independent
storage, complete database restoration, replica election, production RPO/RTO or failover.

### Initial signed-out visual references and accessibility correction

The first full QA run (49149732914) detected a prohibited ARIA label on the generic toast
container. Give it the group role and retain the individual live alert/status roles.
The four initial viewport reference PNGs are reviewed desktop/mobile sign-in and registration
screenshots from artifact 16691542506. Their exact SHA-256 identities are checked during the
isolated import. Normal live QA does not write or update references. A mismatch or a missing
reference remains a test failure; additional screens require separate review.

### Expanded consolidated QA candidate

The contract-boundary suite uses the actual input validator. Simple schema-derived valid examples
exercise required fields, bounds and types; complex conditional schemas still require explicit
examples. Business journeys verify real handover lifecycle, group editing authorization, checklist
transaction rollback and cross-module concurrency. New live browser tests verify persisted medication
and privacy intake. The expanded k6 workload supersedes segmented soak: independent synthetic
fixtures, periodic versioned checklist writes, a continuous two-hour soak with staggered real refresh
rotation, API RSS/CPU ticks, Mongo container CPU/memory and connection-count samples. Credential
fixture files are temporary and not report artifacts. Extended profiles require execution evidence.
The independent replica election uses three disposable Mongo containers and majority writes; this
is not application-level failover. S3 backup/restore exercises separate object keys, not full DR.

## Synthetic data evidence export increment

At the user's request, add automatic pre-cleanup data-evidence/index.html, MongoDB collection
counts, allowlisted record projections (maximum 5,000 per collection, explicitly marked sample
when truncated), indexes, S3 version inventory and per-document exact-version checksum and size
verification. Export only the exact known benign synthetic PNG bytes, never arbitrary staged,
rejected or malware-test content. Count-only for identity/session/invite/idempotency collections;
no secrets, email, names, note text, raw payloads or signed upload URLs. Record IDs retained
for synthetic correlation; not a BSON backup or production data exporter. Main run database
only, scratch databases cleaned by their own tests excluded. Intentional archived missing
object identified via actual fault-test checkpoint, purged object must be absent, unexpected
missing/mismatched document fails QA. Unreferenced service-test objects classified, not
automatically claimed to be unexpected or deleted. Intermediate actual database projections
record dose rollback/retry, document commit rollback/retry, purge failure/recovery and orphan
cleanup. Existing artifact upload and cleanup unchanged. Four new projection/classification
unit cases plus a mandatory real export stage. Expected 411 reported tests and 80 PASS stages
on successful isolated verification. No paid services, no production data; GitHub runner
allowance unknown. Base combined a530cef; standard regressions and two-hour soak were still
running when implementation started. Production/main remain unchanged pending approved gates.

Evidence checks also correlate each document with its actual committed upload record (group, document ID, object key/version, SHA-256 and size). Exported records and counts are bounded, sanitized snapshots rather than complete recoverable database dumps. Historical fault fixture with intentionally deleted archived bytes must match the captured test checkpoint.

## Opt-in real Atlas and AWS provider acceptance (separate from routine QA)

New isolated provider runner: app/qa/provider-acceptance.mjs. Source-only candidate; cloud
acceptance NOT RUN. No cloud credentials embedded in repository, workflow, or evidence.
Rotate any credentials shared in chat or elsewhere. Set new secrets in an ignored
app/.env.provider locally or securely injected environment. Configure a dedicated Atlas
database user for carecircle_synthetic, narrow temporary IP allowlist, dedicated stage
bucket with versioning and all four Block Public Access settings, least privilege IAM
(or short-lived role credentials). ClamAV must actually listen on loopback port 3310
(or explicitly configured local port). Do not enable automatic vault cleanup or point
the runner at production. The stage, bucket and region are explicitly allowlisted.

From app/ after npm ci, with Node >=22.18 within major 22:

```bash
node --env-file=.env.provider qa/provider-acceptance.mjs
```

Required nonsecret settings in that ignored file: NODE_ENV=stage,
CARE_CIRCLE_STAGE=synthetic-atlas, QA_PROVIDER_ACCEPTANCE=CONFIRM_SYNTHETIC_CLOUD,
AWS_REGION=ap-south-1, VAULT_ENABLED=true, VAULT_BUCKET=carecircle-vault-assets-stage,
VAULT_CLAMD_PORT=3310, VAULT_CLEANUP_ENABLED=false. Supply rotated MONGO_URI
and AWS credentials privately; prefer short-lived AWS role credentials.
JWT secret is ephemeral when absent in this provider-only runner; no app tokens are issued.

Validates actual scanner, bucket safeguards, TLS Atlas connection/replica set, transaction
rollback, real presigned POST, validated immutable S3 object, exact version/SHA-256/size,
AES256 and unsigned-read denial, then majority-commits a matching proof record.
One unique synthetic record in qa_provider_acceptance and two unique staging/validated
keys per run; retains these for manual inspection, even if later checks fail.
No broad deletes, fixture seeding, app collection mutation, full QA override, or cloud
fault injection. Reports in ignored app/qa-results/provider-<uuid>/summary.json plus
verified-record.json and synthetic.png on successful commit. No secrets or signed forms
logged; failure reports identify the failing stage. The user can inspect Atlas and
S3 console using exact recorded ID/keys. Delete only those test records/object versions
when finished, or dismantle dedicated resources. Deleting an IAM user does not delete
S3 objects/versions or stop bucket charges. Actual provider charges depend on usage.

Existing Docker QA remains mandatory, including failure injection, load and destructive
recovery. This small provider probe does NOT establish full real-provider API/UI, IAM
policy or production acceptance. Future real API vault journeys require separate isolated
synthetic account/group fixtures and cloud-safe cleanup. No real patient data.

## Real-cloud destructive and failure testing extension

Requested direction: real Atlas/S3 as the cloud acceptance target for all applicable
scenarios, including destructive and fault testing. Do not substitute a cloud probe for
the existing full suite or report unported cases as passed. The opt-in provider runner
now accepts QA*PROVIDER_DESTRUCTIVE=CONFIRM_RUN_OWNED_DELETION in addition to the original
synthetic cloud confirmation. It creates a unique qa_fault*<run> collection with a
validator and tests real MongoDB error 121 after a preceding transactional write,
checks complete rollback, deletes/restores a run-owned record and checks a neighbor.
On actual AWS S3 it checks a missing staging object, checksum rejection for a deliberately
altered synthetic PNG, corrected upload, exact-version permanent deletion, and deletion
of all versions of ONLY the newly generated fault staging key. A separate retained
verified document must still be readable. No database drop, bucket deletion, arbitrary
key deletion, IAM policy change or cluster-wide disruption. Both scratch record IDs
and the generated S3 keys/versions can be inspected using the run report. The primary
proof remains retained. Failure resources may remain for manual inspection.

Provider permissions required for these extra cases include scoped collection creation
and writes, S3 ListBucket/ListBucketVersions, GetObject/GetObjectVersion, PutObject,
DeleteObjectVersion for disposable test keys. Do not use an account with production access.
Real Atlas primary election testing requires supported cluster tier and administrative
control; physical host pause/kill, provider outage, and application-wide transaction
fault matrix are not implemented by this runner. Port each existing case to a dedicated
run-owned environment, retaining its original assertion. Actual cloud acceptance remains
NOT RUN; rotate shared credentials including JWT signing secret. Supply new JWT_SECRET
privately in ignored .env.provider or secure secret manager; do not commit it.
Previous source preflight failed only QA_AUTOMATION.md formatting; corrected workflow
formats both touched app files before mandatory repository preflight.

## Persistent real infrastructure QA candidate

Real mode is the default and never substitutes MongoDB Docker or Moto. Normal stage uses
`carecircle_synthetic`. Automated real QA uses a finite set of persistent Atlas database slots:
`carecircle_qa_atlas`, `carecircle_qa_functional`, `carecircle_qa_auth`,
`carecircle_qa_browser`, `carecircle_qa_dast`, `carecircle_qa_vault`,
`carecircle_qa_faults`, `carecircle_qa_recovery` and `carecircle_qa_restore`.
The separate auth/browser/DAST slots prevent loopback authentication rate-limit collisions between
parallel jobs. Run IDs identify new fixture groups and private manifests; they no longer create
database names. The Atlas probe verifies existing manual-stage index definitions without creating
or changing them, then tests writes and transaction rollback in the dedicated atlas slot.
Application startup lists existing indexes, verifies required options, creates only missing
indexes and refuses incompatible definitions without dropping or rebuilding them.
A separate curated dataset is created in the normal stage database and verified through the real
API, with normal login and real S3 upload/download checks.
Application passwords are generated per fixture; they are not infrastructure credentials.

Configure the protected GitHub environment `real-qa` with secrets MONGO_URI, JWT_SECRET,
AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY and variables QA_ATLAS_HOST, QA_EXPECTED_BUCKET,
VAULT_BUCKET and AWS_REGION. Configure the same values in ignored `app/.env.qa` for local
execution and set QA_INFRA_MODE=real, QA_RETAIN_DATA=true and QA_ALLOW_DESTRUCTIVE=true.
Use `npm run qa:real` locally, run selected modules on reviewed verification branches, or
manually dispatch the final QA workflow with infrastructure real. Allow the runner network in Atlas, scope database permissions to the dedicated
synthetic cluster and bucket permissions to its private versioned QA bucket, including
qa-reports/ writes. Do not grant production access. Disable lifecycle expiration if retained
objects must remain indefinitely. Restrict the environment to reviewed branches and require
approval. Rotate any exposed credentials. No secrets belong in Git.

Private credentials, bounded sanitized data evidence and report summary are stored in S3 under
`qa-reports/<run>/`;
only the status summary is uploaded as a public workflow artifact. The normal local
application uses the existing stage configuration, database and bucket. To examine the
run's accounts locally, use the same credentials and guarded QA run ID with
NODE_ENV=test, CARE_CIRCLE_STAGE=synthetic-qa, QA_INFRA_MODE=real, QA_VAULT_HTTP=true,
VAULT_ENABLED=false, VAULT_CLEANUP_ENABLED=false, QA_DB_SLOT set to the recorded database
suffix and the recorded CARE_CIRCLE_QA_RUN,
with ClamAV available. Normal app TTL indexes still expire transient authentication data.

Candidate status: implementation pending validation. Real TLS network fault routing is implemented
for Linux isolated runners, but not yet verified against Atlas or AWS. Atlas provider primary election
remains BLOCKED pending provider capability and authorized controls. All performance profiles are
DEFERRED. Private artifact and CORS behavior require live acceptance.
No automatic bulk cleanup; explicit destructive tests still delete only their isolated fixtures.

Persistent QA destructive operations are scoped to the current run's synthetic fixture group. The
runner acquires an exclusive database lease before application suites and refuses unexpected
collection validators. Interrupted or timed-out executions retain the lease rather than
automatically taking it over; inspect the runner and collection validators before manually
removing only the matching `qa_runner_leases` record with `_id: active`. Never delete test data
or drop historical databases to recover a lease. The final real regression invokes the same
isolated modules; the local-only legacy runner remains separate. Existing run-named databases
are retained unchanged. Database user permissions must cover the allowlisted slots and existing
manual index reads; provisioning missing collections requires sufficient Atlas capacity.
