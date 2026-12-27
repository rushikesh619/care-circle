# CareCircle v2.2 — Technical architecture & database schemas

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

## 1. Architecture and invariants
Retain React/TypeScript Vite PWA, Node/Express modular monolith, MongoDB Atlas managed replica set via Mongoose, a transactional outbox read by client polling, a reconcile worker, private S3. Select Express as baseline; use supported pinned versions, lockfile and dependency scans. MongoDB is authoritative and the only data store v1 needs. Redis, BullMQ and Socket.IO are outside the v1 scope (see "v1 scope amendment" below). Domain modules identity, membership, tasks, medications, vault, timeline, notifications, privacy. API handlers validate runtime DTO, authenticate session, resolve resource group, authorize predicate, execute service transaction, return canonical DTO. Never trust client groupId or actorId; compare to resolved group. Worker principal explicit SYSTEM with job identifier. Use strict schemas, reject unknown fields, ObjectId refs, date-only strings for DOB/doc dates, UTC Date for instants. `id` string wire mapping to `_id`. No raw DB objects returned.

### Component responsibilities and read/write boundaries
```mermaid
flowchart TD
  UI[React PWA / IndexedDB] --> API[Express REST API]
  API --> AUTH[Session and group authorization]
  AUTH --> DOMAIN[Domain services]
  DOMAIN --> DB[(MongoDB authoritative state / outbox)]
  DOMAIN --> STORAGE[(Private S3 via upload and content gateway)]
  DB --> REC[Reconcile worker: scheduled pass or watch mode]
  REC --> WORK[Version-checked job steps]
  WORK --> DB
  REC --> PUB[Outbox publisher]
  PUB --> SIG[(Per-user sync revision and inbox in MongoDB)]
  UI -->|polls sync-status every 5 s| API
```
Client-side state is a projection, not authorization. Account/group-scoped roster snapshots and pending mutation overlays are read models, not additional clinical records. Store confirmed dose data separately from local pending intent. The database is authoritative. See §4 for transactional write boundaries.

## 2. Schema catalog
Notation: `!` required; `?` optional; all mutable records have `_id:ObjectId!`, `createdAt:Date!`, `updatedAt:Date!`, `version:int!` >=1, `createdBy:ObjectId?`, `updatedBy:ObjectId?` (system actor represented separately). Append-only records have `_id`, `createdAt` instead of updatedAt/version. All group records carry `groupId:ObjectId!`; group identity itself `_id`. Bounded strings and arrays per FSD/API; enums enforced runtime + Mongo JSON Schema. No automatic cascade deletion of clinical history. Every foreign reference resolved and checked within transactional service; deletion is explicit lifecycle operation.

| Collection | Fields beyond common fields | Constraints / lifecycle |
|---|---|---|
| users | name:string!, emailNormalized?:string, phoneNormalized?:string, emailVerifiedAt?:Date, phoneVerifiedAt?:Date, passwordHash:string!, timezone:string!, disabledAt?:Date, mfaEnabled:bool!, sessionEpoch:int! | at least one verified identifier for active account; unique partial indexes; no raw secrets |
| identity_challenges | userId?, identifierHash!, purpose!, secretHash!, expiresAt!, consumedAt?, attempts! | verified contact/reset/MFA proof, TTL purgeAfter |
| sessions | userId!, familyId!, expiresAt!, revokedAt?, lastUsedAt?, mfaAt? | session revocation authoritative, max 30d absolute |
| refresh_tokens | sessionId!, familyId!, userId!, tokenHash!, expiresAt!, consumedAt?, replacementId?, revokedAt?, purgeAfter! | retain consumed hash through family expiry; no plaintext token |
| care_groups | name!, timezone!, recipient:{name!,dob?,gender!,bloodGroup!,allergies?:string[] or null,chronicConditions?:string[] or null,verifiedAt?,verifiedBy?}, preferredHospital?, insurance?:{provider?,policyNumber?,tpaPhone?}, emergencyContacts:[{id!,name!,category!,phone!,notes?,priority!,verifiedAt?}], membershipVersion!, authFence!, activeAdminCount!, activeMemberCount!, consentId!, status:ACTIVE/LOCKED/DELETION_PENDING | 1 recipient; cap; explicit null unknown; contacts max 50, distinct priority; no PHI in group names outside authorized projection |
| group_memberships | groupId!, userId!, role:GroupRole!, relationLabel!, joinedAt!, removedAt? | unique group/user (reactivate same row); one active recipient; counts maintained in group transaction |
| group_invites | groupId!, tokenHash!, role!, relationLabel!, intendedIdentifierHash?, maxUses!, usedCount!, status:PENDING/ACCEPTED/REVOKED/EXPIRED, expiresAt!, purgeAfter!, invitedBy! | 1–10 uses, never raw token; tombstone 30d after expiry |
| invite_redemptions | inviteId!, groupId!, userId!, status:PENDING_APPROVAL/APPROVED/REJECTED, decidedAt?, decidedBy? | unique invite/user; pending does not grant membership; consumes use only on approval |
| consent_records | groupId!, authorityType!, authorityRefEncrypted?, noticeVersion!, scope!, recordedBy!, recordedAt!, withdrawnAt?, reviewAt? | minimize evidence; revoke access on withdrawal unless lawful retention applies |
| tasks | groupId!, type!, title!, description?, scheduledAt!, location?:{facilityName!,address?,doctorName?,mapUrl?}, assigneeId?, assignmentStatus!, executionStatus!, assignmentVersion!, scheduleVersion!, assignedAt?, checklist:[{id!,label!,isDone!,modifiedAt!,modifiedBy?,doneAt?,doneBy?}], prerequisiteDocIds:[], requiresDocumentUpload!, outcome?:{summaryNote!,uploadedDocIds:[],noDocumentReason?,incompleteChecklistReason?,completedBy!,completedAt!,revision!}, cancelledAt?, cancelledBy?, cancelReason? | no stored DECLINED/OVERDUE; nonterminal assignee must be eligible; terminal history retained |
| task_assignment_history | groupId!, taskId!, assignmentVersion!, action:ASSIGNED/ACCEPTED/DECLINED/UNASSIGNED/REASSIGNED/CANCELLED, assigneeId?, actorId?, reason?, occurredAt! | append-only, ordered |
| task_notes | groupId!, taskId!, authorId!, text!, occurredAt!, clientOccurredAt? | append-only; same task access |
| task_outcome_revisions | groupId!, taskId!, revision!, previousOutcome!, correctedOutcome!, reason!, actorId! | append-only |
| medications | groupId!, name!, dosage!, instructions!, source!, frequencyType!, fixedTimes?, intervalHours?, minIntervalHours?, startAt!, endAt?, timezone!, scheduleVersion!, isActive!, stoppedAt?, stoppedBy?, stopReason?, linkedPrescriptionDocId?, generationThrough?, generationFence! | discriminated schedule; no irrelevant fields; immutable version snapshots |
| medication_revisions | groupId!, medicationId!, scheduleVersion!, snapshot!, effectiveAt!, reason!, actorId! | append-only |
| medication_logs | groupId!, medicationId!, scheduleVersion!, doseType:SCHEDULED/PRN, slotKey?, activeSlot?, scheduledAt?, status:SCHEDULED/TAKEN/SKIPPED/MISSED/CANCELLED, reminderState!, medicationName!, dosage!, instructions!, actedBy?, actedAt?, recordedAt?, skipReason?, lateReason?, claim?:{userId!,expiresAt!}, supersededAt? | scheduled slotKey required; PRN no scheduledAt; TAKEN/SKIPPED history not overwritten except correction; cancelled slots retained |
| dose_history | groupId!, logId!, previousStatus?, newStatus!, previousVersion?, actorId?, reason?, actedAt?, recordedAt!, requestId! | append-only |
| upload_sessions | groupId!, userId!, linkedTaskId?, assignmentVersion?, stagingKey!, immutableKey?, objectVersion?, expectedMime!, expectedBytes!, checksum!, state:PENDING/UPLOADED/VALIDATED/COMMITTED/FAILED/EXPIRED, expiresAt!, purgeAfter!, committedDocId? | unique staging/immutable key; expire incomplete staging; never expose unverified object |
| medical_documents | groupId!, title!, category!, documentDate!, summary?, summaryProvenance?, s3Key!, objectVersion!, checksum!, mimeType!, sizeBytes!, sharedWithCaregivers!, linkedTaskId?, assignmentVersion?, uploadedBy!, isArchived!, archivedAt?, archivedBy?, purgeAfter?, storageDeletedAt?, legalHold! | clean committed files only; immutable object; default private; purge tombstone retained per policy |
| timeline_entries | groupId!, entryType!, title!, summary?, sourceType!, referenceId!, actorId?, occurredAt! | append-only; source permission evaluated at read, correction new entry |
| audit_logs | groupId?, actorType:USER/SYSTEM, actorId?, action!, entityType!, entityId?, requestId!, metadata:allowlisted typed diff, occurredAt! | append-only access; no secrets/free-form clinical text; restricted read |
| notifications | userId!, groupId!, type!, sourceId!, dedupeKey!, priority!, state:UNREAD/READ/RESOLVED, deliveryState:PENDING/SENT/FAILED, readAt?, resolvedAt?, purgeAfter? | unique per recipient/dedupe; safe generic push |
| devices | userId!, sessionId!, tokenEncrypted!, tokenHash!, platform!, lastSeenAt!, revokedAt? | unique token hash; remove invalid tokens |
| idempotency_records | userId!, groupId? (null for account), operation!, key!, requestHash!, responseRef?, statusCode!, responseVersion?, expiresAt! | unique user/group/operation/key; atomic with write; do not store raw secret responses; reauthorize replay |
| outbox_events | eventId!, groupId?, aggregateType!, aggregateId!, aggregateVersion!, eventType!, actorType!, actorId?, correlationId!, occurredAt!, audiencePolicy!, state:PENDING/LEASED/PUBLISHED, attempts!, nextAttemptAt!, leaseUntil?, publishedAt? | append event identity; no sensitive payload; publisher resolves current authorized recipients; durable retries |
| job_execution_records | jobKey!, groupId!, jobType!, resourceId!, assignmentVersion?, scheduleVersion?, dueAt!, status:PENDING/RUNNING/DONE/SUPERSEDED/FAILED, attempts!, nextAttemptAt?, leaseUntil? | deterministic unique jobKey; the reconcile worker reads and claims these records directly (no queue transport in v1) |
| privacy_requests | userId!, groupId?, type:ACCESS/EXPORT/RECTIFY/DELETE/WITHDRAW, status!, requestedAt!, resolvedAt?, evidenceRef? | restricted privacy staff, retention policy |

## 3. Indexes (candidate baseline; measure in staging)
`u` unique, `p` partial, `ttl` expiry. Include groupId on all group query predicates. _id implicit. No redundant indexes without query plan review.

| Collection | Indexes |
|---|---|
| users | emailNormalized(u,p:string), phoneNormalized(u,p:string) |
| identity_challenges | secretHash(u), purgeAfter(ttl) |
| sessions | userId/revokedAt, familyId(u), expiresAt(ttl after retention if appropriate) |
| refresh_tokens | tokenHash(u), familyId/revokedAt, userId/revokedAt, purgeAfter(ttl) |
| group_memberships | groupId/userId(u), userId/removedAt/groupId, groupId/role/removedAt; groupId(u,p active CARE_RECIPIENT) |
| group_invites | tokenHash(u), groupId/status/expiresAt, purgeAfter(ttl) |
| invite_redemptions | inviteId/userId(u), groupId/status |
| tasks | groupId/scheduledAt/_id, groupId/assignmentStatus/executionStatus/scheduledAt/_id, groupId/assigneeId/executionStatus/scheduledAt/_id |
| task_assignment_history | groupId/taskId/assignmentVersion/occurredAt/_id |
| task_notes | groupId/taskId/createdAt/_id |
| task_outcome_revisions | taskId/revision(u) |
| medications | groupId/isActive/_id, isActive/generationThrough |
| medication_revisions | medicationId/scheduleVersion(u) |
| medication_logs | medicationId/slotKey(u,p doseType=SCHEDULED and supersededAt absent via activeSlot flag), groupId/scheduledAt/_id, medicationId/status/scheduledAt, medicationId/doseType/actedAt(desc), status/scheduledAt |
| dose_history | groupId/logId/recordedAt/_id |
| upload_sessions | stagingKey(u), groupId/userId/state, state/expiresAt, purgeAfter(ttl only after cleanup) |
| medical_documents | s3Key(u), groupId/isArchived/documentDate(desc)/_id(desc), groupId/isArchived/category/documentDate(desc)/_id(desc), groupId/isArchived/sharedWithCaregivers/documentDate(desc)/_id(desc), isArchived/purgeAfter |
| timeline_entries | groupId/occurredAt(desc)/_id(desc), groupId/entryType/occurredAt(desc)/_id(desc) |
| audit_logs | groupId/occurredAt(desc)/_id(desc), actorId/occurredAt(desc) |
| notifications | userId/dedupeKey(u), userId/state/createdAt(desc)/_id(desc), purgeAfter(ttl) |
| devices | tokenHash(u), userId/revokedAt |
| idempotency_records | userId/groupId/operation/key(u), expiresAt(ttl) |
| outbox_events | eventId(u), state/nextAttemptAt/leaseUntil |
| job_execution_records | jobKey(u), status/dueAt/nextAttemptAt |
| consent_records / privacy_requests | groupId/recordedAt or userId/requestedAt, status/requestedAt |

For slot uniqueness use explicit `activeSlot:boolean!` on scheduled logs; partial unique index `{medicationId:1,slotKey:1}` where `{doseType:'SCHEDULED',activeSlot:true}`. Historical TAKEN/SKIPPED slots retain activeSlot=true; only superseded future unresolved slots false. SlotKey canonical UTC scheduled instant; schedule revision not part of active uniqueness. Use upsert with $setOnInsert; catch duplicate key and read canonical log. PRN has no slotKey/activeSlot. Search title/summary via bounded normalized substring on group-limited results initially; no unescaped regex; production search index must filter group and visibility *before* results/count. Use keyset pagination timestamp+_id, signed cursor bound to query/user/group. Batch actor/doc resolution via $in and group predicate; avoid per-item queries. Benchmark explain executionStats, realistic group volume, worker load.

## 4. Transaction and concurrency rules
Use Mongo replica-set transactions with retry for transient conflicts, majority write concern. For each sensitive group write, conditionally increment group authFence on same group document with membershipVersion and ACTIVE status after reading active membership; membership/consent changes update same group document and increment membershipVersion. This intentionally serializes writes per group, acceptable small groups; load-test contention. Recheck current membership within transaction; stale cache cannot grant access. For reads and delivery consult authoritative current membership (primary reads; revocation boundary = authorization decision, already transmitted data cannot retract). Idempotency lookup AFTER authorization; compare canonical request hash, key reuse mismatch 409; store response reference and original version in same transaction; for changed access return 403. Idempotency retention 30d, queue max age 7d; no secret replay for invite/auth/upload URLs; special fresh authorization and reissue only if permitted. Do not retry non-idempotent requests automatically. CAS on expected version and state/assignee/assignmentVersion; 409 returns safe current version and authorized representation; no client clock LWW. Parent task version used for checklist/note. PRN transactions also increment medication generationFence to serialize cooldown evaluation. Every mutation writes domain, audit, relevant timeline, notifications and outbox atomically. External S3 and email (and any later push or queue broker) are not in the Mongo transaction: durable state machine/outbox reconciler. Mongo transaction retry must not send external effects. Use bounded retry and 503 after exhaustion.

### Client read-model and queue integration
- Authorized snapshot contains group/member versions, minimal roster, SOS, current-week/overdue tasks, active regimens and daily doses. Persist only permitted fields in the current account/group partition; replace atomically, not append blindly.
- A pending acknowledgment is keyed by account, group and dose ID. Read model = canonical server dose plus presentation overlay derived from the queue. Do not mutate canonical dose version or status merely because a queue write succeeded. Pending/sending/retry prevents duplicate dose actions.
- Team renders last authorized roster when offline within permitted cache lifetime. No offline mutation to membership, no cache of invitation secrets. Missing snapshot is distinct from empty team. Revocation and account changes invalidate cache, in-flight reads and pending presentation state.
- Current React prototype uses an in-memory roster, a local synthetic domain engine and IndexedDB for queued writes; durable roster persistence and actual backend transactions are required production work, not implemented features.

## 5. Jobs and recurrence
job_execution_records are the durable intent and, in v1, also the only job transport: there is no BullMQ or Redis queue. jobKey = type/resource/assignmentVersion/scheduleVersion/slot. The reconcile worker (`server/reconcile.mts`) runs either as one pass (the pilot's scheduled GitHub Actions job, every 10 minutes, best effort) or in watch mode (a pass every minute and an outbox batch every two seconds) on a host that can run a background process; each pass picks up whatever is due, so a missed run delays work without losing it. Exponential retry with jitter (1s–5min, max 8 attempts then FAILED + alert; reconciliation operator requeues). Worker reads authoritative versions and membership, CAS state and durable execution record; stale jobs mark SUPERSEDED. All worker writes transactional + outbox. Generate rolling 168h (`slotHorizonMs` in `server/schedules.mts`; 48h before 27 Dec 2026), topped up about every 6h, and immediately on create/edit; deterministic slot upsert, serialize generation with regimen version/fence; no duplicate future slots. On stop, mark future unresolved logs CANCELLED/superseded and invalidate jobs. On edit, update scheduled logs in place (`doseChanges`, rule in 01 §5); a log's scheduleVersion is the revision that set its time, so reminders do not compare it with the regimen's. A moved log gets reminderState PENDING and no claim. Worker checks state before transition and delivery. No guaranteed recall of already sent pushes, display canonical state on open. Reconcile unresolved past dose threshold even if reminder failed; missed = unconfirmed. Separate push provider status. Handover SLA and reminder jobs per assignment/schedule version, start and overdue jobs per FSD; cancellation terminal. Outbox publisher leases, retries, dedupes via eventId, recomputes recipient authorization. There is no event replay; clients recover through the snapshot protocol in 03/04. S3 cleanup daily + retry; restore/purge race guarded by transactional claim and object version. Retention purge jobs do not delete metadata before audit/privacy policy permits.

## 6. Deployment and operations
Separate Atlas projects and credentials for staging/prod, managed Mongo replica-set transactions. S3 private with block public access, encryption and strict IAM, staging lifecycle. API behind TLS; polling is plain stateless HTTP, so no sticky routing is needed. CI validates contract schemas, migrations, indexes and negative authorization tests. Metrics: API p95/errors, transaction conflicts, job lag/retries, outbox age, sync conflicts, S3 quarantine, denied access; no PHI labels. Daily encrypted backups + point-in-time restore, restore drills quarterly; rebuild jobs from authoritative records and reconcile missed states before enabling reminders. Define on-call runbooks, service outage banners, RPO/RTO per FSD. No production release until measured targets and security/privacy sign-off.

## Implementation increment (unverified)
`app/server/` introduces Mongo replica-set transactions, partial indexes, per-group fence, scoped read projections and durable audit/idempotency/outbox records for two mutations. The current implementation uses native Mongo collections through a Mongoose connection; strict persisted schemas, migrations, full index catalog, outbox publisher, workers and infrastructure are still pending. The server is synthetic-only and not deployable.

### Database hosting decision: MongoDB Atlas
The owner selected Atlas instead of a self-managed local MongoDB instance. Retain transaction, majority write concern, primary read and index requirements. Synthetic staging uses a dedicated Atlas project/database and a server-only TLS SRV connection, with no local database dependency. Production requires a separately approved project/cluster, region, capacity, encryption, private networking or restricted egress IPs, backup/PITR and restore testing. Free development tier is not an approved production tier. See app/README.md. No live cluster connection has been verified in this change.

### Identity implementation increment
Added unique partial email index, identity challenge and MFA enrollment TTL indexes, hashed refresh token family records, session lookup and rate-limit counters. Group creation atomically persists consent, group, initial membership, timeline, audit, outbox and idempotency. Existing fixture rows are preserved; no migration or deletion. Production schema validation, migrations, retention review and race tests remain pending.

### Group management implementation increment
Added invite token-hash/expiry indexes, unique invite redemption and active recipient indexes, notification dedupe and task assignment history indexes. Membership writes use group authorization fence and account onboarding fence; update membership and group versions/counts, assignment history, obsolete job state, notification intent, audit and outbox within transactions. Unassignment is bounded to 500 open tasks per operation and rejects larger workloads pending reviewed batch policy. Production races, migration and index execution plans remain unverified.

### Group UX fixes
Rotation replaces existing invite tokenHash transactionally, increments invite version, preserves bound identity, usage/expiry and approval rows. MFA step-up updates the active session timestamp and replay-protected account step in one transaction. Admin pending applicant projection queries only IDs from the scoped redemption page; no schema migration. No new production acceptance evidence.

### Invite recovery and contact confirmation
New/rotated invite stores tokenEncrypted AES-256-GCM with domain-separated derived staging key, per-record random IV and AAD binding invite/group/original creator; tokenHash remains redemption lookup. Clear ciphertext on revoke or exhausted use; expiry denies reveal, existing 33-day TTL tombstone purges remaining ciphertext. No backfill for hash-only records. Contacts record server verifiedAt/verifiedBy on synthetic attestation; preserve only for unchanged identity/category and the same set of numbers (since 27 Dec 2026 the order of a contact's numbers, that is which one is the default, and the contact's place in the list do not end it; a number added, removed or changed does). User response projects boolean mfaEnabled. No migrations or new indexes. Production managed key rotation and earlier expiry cleanup remain open.

### Core care workflow implementation
Shared care service uses current group fence, role checks, CAS, signed timestamp/id pagination, idempotency, audit/outbox records. New task_outcome_revisions and medication_revisions unique indexes, task note and timeline/audit indexes. Local reconciliation process performs group-consent/fence checks per record and uses deterministic active slot upsert; no past phantom generation. No Redis/BullMQ durable transport yet. Timeline pages may contain fewer items after source authorization; next cursor advances over scanned rows. Medication history pages use createdAt/id while UI sorts visible page by dose time. Performance and concurrency tests pending.

Notification read pages use user-bound timestamp/id cursors, active group lookup plus source authorization, and owner-specific versioned read state. Index userId/createdAt/_id added. Filtered pages may be short; next cursor advances across scanned records.

Timeline events now optionally store sourceRevision (task outcome revision or medication schedule revision), memberSnapshot (role/relation at event), and groupNameAtEvent. No migration/backfill required; old events resolve historical revisions by timestamp where available. Historical source permissions remain authoritative.

### Vault candidate schema and worker
medical_documents and upload_sessions use existing collections (implementation fields uploadedBy/mimeType/sizeBytes/objectKey/objectVersion/scanState rather than proposed userId/expectedMime/expectedBytes/s3Key aliases). Unique uploadId and stagingKey, group/archive/createdAt pagination and expiry/cleanup indexes. Conditional create-only deterministic validated key, exact S3 version, no file bytes in Atlas. Commit transaction consumes upload session and writes document/timeline/audit/outbox. 5m policy/session, bounded 15MiB buffer and local scanner. Cleanup claims archived legalHold=false, deletes exact version and audits tombstone; expired uploads cleaned after one-hour delay, TTL after cleanup. Production index ordering, race/retry and legal hold workflow need review.

## MongoDB outbox refresh publisher (synthetic staging)

The existing reconciliation worker now processes bounded pending outbox batches every two seconds in watch mode. For supported source types, it resolves current group/consent and membership under the group fence, checks current source visibility, atomically materializes an opaque per-user/group refresh revision, and marks the event PUBLISHED. There is no external side effect in the transaction. Retry failures are backed off and eventually marked FAILED; unsupported or unavailable sources record a no-delivery outcome. A new authenticated GET /groups/{groupId}/sync-status endpoint returns only the requesting member's revision and membershipVersion, not event content. The client polls every five seconds while online and idle and refetches the authorized group list/snapshot on a changed revision. The existing 30-second/focus/reconnect fallback remains, including for former source viewers, unsupported notification events and missed signals. This is a staging polling transport, not Socket.IO, event replay, push delivery or Redis/BullMQ. Live competing-worker, revocation, backlog and retry tests remain outstanding. No additional environment variables or dependencies.

## v1 scope amendment — Redis, BullMQ and Socket.IO (owner decisions, 16 and 19 December 2026)

Redis, BullMQ and Socket.IO are not part of v1. This document's architecture, job and environment
sections above are written for the v1 design; 03 and 04 carry the matching amendments.

- **Change delivery:** every mutation still writes an outbox event in its transaction. The
  outbox publisher (part of the reconcile worker) rechecks authorization, writes inbox
  notifications and raises a per-user, per-circle revision in `sync_signals`. Clients poll
  `GET /groups/{groupId}/sync-status` every 5 seconds while online and reload the snapshot when
  the revision or membership version changes. Nothing is pushed to the client.
- **Jobs:** `job_execution_records` plus the reconcile worker, as described under the job
  section; no queue broker.
- **Redis:** not required and off by default. The only Redis code in the repository is an
  optional sign-in throttle (`server/redis.mts`, enabled only by `REDIS_ENABLED=true` with a
  loopback URL) and its `/health/redis` probe; it is kept for a later release and never decides
  access. With Redis off, the per-address sign-in limit is held in the API process's memory
  (adequate for one instance) and per-identifier attempt limits are MongoDB counters.
- **Latency:** a change made by another member appears within about one poll (5 seconds) once
  its outbox event is published. On the free pilot host there is no background worker, so
  publication and reminders wait for the next pass: about 5 minutes with the external scheduler
  (`GET /internal/reconcile`), but 3 to 10 hours with GitHub's schedule alone (observed 20–24
  December). A dose reminder is created only within 45 minutes of the dose. A host with a watch-mode worker publishes within seconds.
- **Later release:** real-time delivery (Socket.IO), a queue broker and SMS or push can be added
  without changing the stored model; the outbox and job records already hold what they need.
