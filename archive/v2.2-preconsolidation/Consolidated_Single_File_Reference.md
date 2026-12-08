# CareCircle v2.2 — Complete consolidated specification

**Reading copy** generated from the six authoritative documents in the documentation package. For implementation, use those files and the included machine-readable contracts; relative links in this reading copy refer to package paths.



| Document | Authoritative responsibility |
|---|---|
| [01 Product & functional specification](CareCircle_Consolidated_v2_2/docs/01_PRD_FSD.md) | Scope, actors, permissions, business rules, workflows, acceptance criteria |
| [02 Technical architecture & database](CareCircle_Consolidated_v2_2/docs/02_Technical_Design_Schemas.md) | Data models, constraints, indexes, transactions, outbox, background jobs |
| [03 REST & real-time contract](CareCircle_Consolidated_v2_2/docs/03_API_Real_Time_Contract.md) | Endpoints, DTO conventions, events, synchronization and errors |
| [04 Security, privacy & operations](CareCircle_Consolidated_v2_2/docs/04_Security_Offline_Operations.md) | Identity, file security, offline storage/replay, failure recovery, infrastructure |
| [05 UI/UX design & interaction](CareCircle_Consolidated_v2_2/docs/05_UI_Design_System.md) | Responsive screens, visual tokens, component and interaction states |
| [06 QA, traceability & verification](CareCircle_Consolidated_v2_2/docs/06_QA_Traceability_Verification.md) | 78 audit findings, test gates, executed evidence, known gaps and approval decisions |

Machine-readable contracts: [OpenAPI 3.1](CareCircle_Consolidated_v2_2/contracts/openapi.json), [AsyncAPI 3.0](CareCircle_Consolidated_v2_2/contracts/asyncapi.json). Their `info.version` is 2.0.0 intentionally: v2.2 is the product/UI baseline, not a change to `/api/v2` or schemaVersion 2. Recorded test outputs are in `evidence/`.



---

## CareCircle v2.2 — Product requirements & functional specification

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

**Authority:** Defines product behavior and permissions. Technical design, REST/events, security/offline and UI documents implement these rules. Any mismatch blocks release. Proposed policy values remain subject to owner and privacy approval.

### 1. Scope and actors
CareCircle coordinates care for a loved one across cities; it records clinician-provided instructions, not diagnosis, treatment, dosage recommendations, or lab interpretation. One group = one recipient. Locale en-IN; default IANA zone Asia/Kolkata; date-only DOB and document date (YYYY-MM-DD); timestamps UTC RFC3339; display local group time. Normalize mobile numbers to E.164; allow emergency short codes 112/108/102 and landline/toll-free formats separately. Verify local numbers before presenting them as patient-specific contacts. No claim of emergency dispatch or guaranteed medication delivery. Do not use CareCircle as sole medication record or emergency service.

**P1 product choices:** ordinary accounts may create groups if they have no existing membership or an active admin/family membership somewhere; an account with only recipient/caregiver roles cannot. Creating a group grants no access to other groups. Group cap 100 active memberships, max 1 linked recipient account, 20 pending invites, 50 contacts, 100 checklist items/task, 20 document links/task. Limits are proposed configurable guardrails. Multiple admins allowed; at least one always required. No medical defaults for missing data. Consent authority required before storing identifiable patient data; see 04. Account recovery and data requests are in scope; clinical services, automatic emergency calls, and clinical advice are excluded.

#### Product objectives, personas and release scope
The primary outcome is fewer coordination gaps between geographically separated family members and caregivers, with an accountable handover, one shared medication record, an authorized medical vault and quickly available SOS information. CareCircle is a record-keeping and coordination tool, not a medical decision maker.

| Persona | Primary goal | Main workflow |
|---|---|---|
| Primary admin | Organize a recipient's care and access | Create group, invite members, delegate, review and manage access |
| Family member | Coordinate care from any location | Review upcoming care, assign tasks, record or review doses and documents |
| Care recipient | View and participate in own care | Read care context and SOS, acknowledge doses, upload records |
| Caregiver | Perform assigned responsibilities | View assigned tasks, accept/decline, record checklist and outcome, log doses |

The initial responsive web release covers identity/onboarding, multi-patient group switching, Overview/SOS, Handovers, Medications, Vault, Team, Timeline/Audit and Sync. Notification inbox and privacy requests are part of the production scope; no new capabilities are implied by visual mockups. Success measures are proposed service and QA gates in §8, rather than invented business KPI targets.

### 2. Permission matrix (deny by default)
A = PRIMARY_ADMIN; F = FAMILY_MEMBER; R = CARE_RECIPIENT; C = CAREGIVER. Role is per group, never global. All operations require active membership and authorized session unless explicitly public. All links require same group. Roles listed below are exhaustive; server applies predicates before projection, count, search, event, download and write.

| Operation | A | F | R | C |
|---|---|---|---|---|
| Read group, SOS, team display names | yes | yes | yes | yes |
| Edit recipient / contacts | yes | yes | no | no |
| Manage invites / member roles / removal / transfer | yes | no | no | no |
| Leave group | last-admin guard | yes | yes | yes |
| Read tasks, checklist and notes | all | all | all | assigned only |
| Create/edit/reassign task | yes | yes | no | no |
| Cancel task | yes | creator only | no | no |
| Accept/decline/complete | assigned only | assigned only | no | assigned only |
| Toggle checklist / append task note | accepted assigned only | accepted assigned only | no | accepted assigned only |
| Correct completed task | yes, reason | no | no | no |
| Read active and historical medication schedules/doses | yes | yes | yes | yes |
| Create/edit/stop regimen | yes | yes | no | no |
| Acknowledge / claim / PRN log | yes | yes | yes | yes |
| Correct dose | yes | yes | no | no |
| Upload document | yes | yes | yes | assigned active task only |
| View document | yes | yes | yes | shared AND not archived |
| Set sharing / archive / restore | yes | uploader only | no | no |
| Read timeline | source-authorized | source-authorized | source-authorized | source-authorized |
| Read audit log | yes | yes | no | no |
| Own notification inbox / device registration | yes | yes | yes | yes |

Archived documents visible only to admins and family uploader via archive filter, never standard task links/view. Restore during retention if object still present. Caregivers cannot set sharing (including at upload); an admin/family uploader must explicitly share. No admin override for accepting someone else's assignment: reassign to self then accept. All admin overrides/corrections require reasons. Group members see only name, role, relation label, not login/contact credentials. Reassignment immediately removes former caregiver task visibility; minimal user-scoped membership invalidation triggers cache purge.

### 3. Group and identity workflows
- Register with verified email or phone (at least one); normalized unique verified identifiers; pending registration grants no patient access. Login requires verified identifier/password; reset via one-time proof; privileged admin MFA required. User timezone is presentation only, group zone drives dose recurrence. Group creation validates name, consent record and optional recipient DOB/gender/blood group/allergies/conditions; null means unknown, [] means explicitly none known, do not conflate. Gender MALE/FEMALE/OTHER/UNKNOWN. Blood group A+/A-/B+/B-/AB+/AB-/O+/O-/UNKNOWN. Initial emergency directory includes user-confirmed contacts; public short codes clearly labeled.
- Admin creates invite with target role (not admin), relation label, verified recipient identifier for single-use; multi-use invites require each redemption pending admin approval before access. 72h expiry, 1–10 uses; cryptographic opaque secret displayed once. Approve/reject pending redemption; repeated same-user redemption returns existing result without consuming another use. Revoke unused invites. Expiration 410 during tombstone retention. Members and role changes are atomic with audit and invalidation. Transfer admin only to active F; may then remove/downgrade previous admin. Last admin guard covers self/other removal, downgrade, account deletion. Remove or ineligible role unassigns all open assignments, increments assignmentVersion and cancels obsolete jobs; notify creator/admin. Bound group size; split membership collection. A recipient role cannot be assigned tasks.

#### End-to-end onboarding and switching
Verified account → authorized group creation (creator only) or invitation redemption → approval if required → group membership → patient switcher populated only by authorized groups → selected group snapshot. Clear patient-specific filters, pending modal context and cached selections on switching; never reuse a role or patient context from another group. Offline group switching is disabled in the current prototype; production must not switch to an unauthorized or expired cache. No active membership: show an empty state with only eligible creation or invitation actions.

### 4. Handover lifecycle (CC-004/005/044/045/050)
Use independent assignmentStatus UNASSIGNED/PENDING_ACCEPTANCE/ACCEPTED, executionStatus NOT_STARTED/IN_PROGRESS/COMPLETED/CANCELLED, and computed isOverdue (nonterminal and server now >= scheduledAt + 2h). DECLINED is historical event, not persisted active state; OVERDUE is a filter/derived badge. AssignmentVersion increments on each assign/unassign/reassign, task version increments per mutation. Task type APPOINTMENT/ERRAND/LAB_TEST; title, optional description/location, UTC scheduledAt; checklist, prerequisite docs, requiresDocumentUpload. Server validates https map URLs; no fetch. New task unassigned unless eligible assignee supplied. Each assign creates history and notification; accepted ownership remains until reassignment/cancel. Reassign open tasks resets execution to NOT_STARTED, preserves checklist and notes, records previous assignment. Reschedule increments scheduleVersion; preserves acceptance and checklist; worker recomputes deadlines. No terminal edits; correction appends outcome revision (does not reopen).

| Action | Preconditions | Result |
|---|---|---|
| Create | A/F, valid group links | UNASSIGNED or PENDING_ACCEPTANCE, NOT_STARTED |
| Assign / reassign | A/F, nonterminal, eligible active member | PENDING_ACCEPTANCE, NOT_STARTED; assignmentVersion++ |
| Accept | exact assignee, eligible role, pending, matching assignmentVersion/version | ACCEPTED; IN_PROGRESS immediately if within 2h of start |
| Decline | same as accept, nonblank reason 1–500 | UNASSIGNED, assignee null, history DECLINED, notify creator |
| Start worker | accepted, nonterminal, now >= scheduledAt-2h, current versions | IN_PROGRESS |
| Checklist / note | accepted assignee, nonterminal, expected task version | explicit isDone, item modifiedAt/by; first checked item starts task; note append |
| Complete | accepted assignee, NOT_STARTED or IN_PROGRESS, current assignment/version | COMPLETED, outcome and timeline atomically |
| Cancel | A or F creator, nonterminal, reason | CANCELLED; invalidate jobs, notify assignee |
| Correct completion | A, completed, reason, current version | append outcome revision and timeline correction |

Completion requires summary 8–2000 chars. If requiresDocumentUpload, at least one committed, nonarchived, clean same-group outcome doc linked to this task and uploaded for this assignment by the assignee, OR noDocumentReason 10–500 trimmed chars; mutually exclusive evidence/reason. For caregiver, own linked outcome may be used as evidence even if private (no view capability implied). Incomplete checklist allowed with explicit confirmation and reason (10–500); never silently skipped. Completion uses server accepted time. SLA due=min(assignedAt+6h,scheduledAt-1h), immediate if in past; once per assignment/schedule version to creator and admins. Reminder at -24h/-2h if accepted and due; omit past reminders on new scheduling except current start transition. Overdue notification once per schedule revision; overdue never overrides assignment/terminal state.

#### Handover context and acceptance examples
Each handover includes title, appointment time, hospital/clinic, clinician name if known, location/map link, task-specific prerequisite checklist and authorized historical records. Checklist content is supplied by the care team or clinician (not generated medical instructions). The detail view exposes only actions permitted by the matrix. A declined assignment releases the assignee and preserves its reason in history. When a document-required completion has neither valid evidence nor a valid reason, return 422 COMPLETION_DOC_REQUIRED without altering the task, timeline or audit of successful completion. A task must never move between patient groups.

### 5. Medication regimen and dose state
Only clinician-entered medication name/dosage/instructions/prescriber (or recorded source) are displayed. Store schedule versions; editable fields: name, dosage text, instructions, source, startAt, endAt exclusive, frequency. FIXED_TIMES: unique local HH:mm 1–24; INTERVAL_HOURS: positive integer 1–168, exact UTC anchor; PRN: minIntervalHours 1–168, no scheduled reminder; optional end. No autonomous clinical calculations. Editing/stopping effective immediately at server commit, cancel/supersede unresolved future slots and claims, keep prior history, past unresolved slots remain reviewable. Group timezone changes apply to new schedule revisions only. Future occurrence generation uses current revision and stable slot key. Never generate a historical phantom dose without explicit reconciliation. DST gap advances to first valid local instant; overlap uses earlier instant once. UTC interval schedule independent of DST. Zone change confirmation required.

Dose types SCHEDULED/PRN. Dose status SCHEDULED/TAKEN/SKIPPED/MISSED/CANCELLED; reminderState NOT_APPLICABLE/PENDING/SENT/FAILED separately. MISSED means *not confirmed by deadline*, not proven not administered. Worker checks all unresolved scheduled doses at scheduledAt+45m regardless of reminder success; group A/F only alert once. Claim is optional coordination lock for online administration, expires after 5 min, release by claimant, no clinical guarantee. Show current claimant to authorized members. Require online claim/ack confirmation for shared administration when possible; offline logging is record of already performed action, clearly pending, never proof another person has not administered. Claims do not prohibit recording already-performed action by authorized other member; warn and require explicit confirmation. Acknowledgment transitions SCHEDULED -> TAKEN/SKIPPED; MISSED -> TAKEN/SKIPPED with late-record reason. TAKEN/SKIPPED terminal except correction A/F with reason; CANCELLED rejects acknowledgment. SKIPPED needs reason 1–500. Reject future actedAt beyond 2 min clock tolerance or before schedule creation; store reported actual time and server recordedAt, late/offline distinction. Conflicting requests 409, no overwrite. Corrections append history, resolve prior missed alert and send update. PRN creates one log per idempotent command, checks latest reported TAKEN in transaction, warning based only on recorded clinician interval; require warning acknowledgment, never tell user it is safe to take a dose. Simultaneous PRN logs serialize on medication revision. Log correction and timeline/audit use group scope.

#### Medication tracker interaction and safety
Daily tracker uses the active recipient's timezone and schedule slots. Each record displays name, prescribed dose text/instructions where authorized, time, actual recorded status, and the permitted actions. Regimen management is distinct from dose acknowledgment. Fixed time examples: 08:00 and 20:00 local slots; interval example: every N hours from the recorded start instant. PRN does not generate scheduled instances. These examples describe recurrence, not medical instructions. When a dose is unconfirmed offline, do not imply that it has not been administered by another person. Pending local acknowledgment is presented according to §7; a correction requires an authorized role and explicit reason.

### 6. Vault, timeline, SOS
Allowed PDF/JPEG/PNG/WEBP; 15 MiB=15,728,640 bytes maximum, nonzero, one file per upload session, multiple docs per completion. User-entered title 1–200, category PRESCRIPTION/LAB_REPORT/DISCHARGE_SUMMARY/SCAN_IMAGING/INSURANCE/OTHER, documentDate YYYY-MM-DD, optional summary <=2000 with provenance USER_ENTERED/CLINICIAN_PROVIDED, default private. Actual file verified, scanned and promoted immutable before commit. Caregiver requires assigned active task and cannot make shared; use private outcome evidence if needed. List/search only authorized metadata; view via authenticated gateway. Archive hides immediately; restore allowed before 30d purge if authorized; purge bytes on schedule unless legal hold; source links become unavailable, do not expose title to unauthorized role. No direct URL stored. Timeline types GROUP_CREATED/MEMBER_JOINED/MEMBER_REMOVED/TASK_COMPLETED/TASK_CORRECTED/DOCUMENT_UPLOADED/MEDICATION_STARTED/MEDICATION_UPDATED/MEDICATION_STOPPED/EMERGENCY_NOTE. Source-based read auth including archive/share changes and task ownership, minimal safe title; historical entries not rewritten, corrections appended. Audit restricted A/F, typed redacted diffs; read access and consent events audited. Stable cursor pagination type/date filters. Emergency notes are manual coordination messages, not emergency dispatch. SOS pinned on home, patient name, verified/unknown fields, structured preferred hospital/insurance/TPA, prioritized contacts and last verification/sync. Editing shows provenance, never silently guesses age, blood group or doctor number. Cache stale warning always when offline; emergency dial links only to actual recorded/verified numbers or labeled public emergency services.

#### Document and emergency workflows
Choose an authorized patient → select category/date/title/file → obtain bound upload session → upload → validate/scan → commit → show document only after commit → update authorized timeline. A caregiver upload is tied to an assigned active task; default privacy is false for sharing. Archive removes it from standard views immediately; authorized restoration is conditional on object availability. SOS is reachable directly on Overview without menu navigation and always names the selected recipient. Contacts distinguish primary doctor, preferred hospital, ambulance, insurer/TPA and family; public emergency short codes are labeled separately. Unknown details are shown as unknown.

### 7. Offline and UX
Read cache minimal SOS, week tasks, active meds, daily doses and authorized active-group team roster (name, role, relationship, ID/version); no files, audit, invites, private summaries or access tokens stored in service-worker cache. Partition by user/group, lock on expiry/account switch, purge revoked group on reconnect, explicit logout clears local data after warning about pending writes (04). Cached data can be stale; display last sync. Only LOG_MEDICATION_DOSE, TOGGLE_CHECKLIST_ITEM, ADD_TASK_NOTE may queue; all other writes require online. Replay after auth and snapshot, per operation idempotency key, target ID, group/user, full payload, expected version, client occurredAt. Do not apply speculative dose as confirmed. Immediately show TAKEN/SKIPPED — pending sync on its card after durable queue save, retain the last confirmed status, suppress duplicate Taken/Skipped/claim/correction actions for active pending writes, and link to Sync. Discard or rejection removes pending overlay; rejection shows the authoritative state and review reason. Team roster remains read-only offline with last sync time; invite/role/remove/leave controls require connection. FIFO per aggregate; independent aggregates can continue after a failure, dependent commands blocked until resolution. Retry network/429/5xx; 403/409/422 rejected with reason and explicit retry as new command after user reconciliation. Never discard unacknowledged operations silently. No background medical decisions.

#### Current interaction requirements (all supported screens)
Overview provides patient context, SOS and shortcuts. Handovers present assignment/execution badges and contextual actions. Medications prioritize dose tracker above schedule management; Vault supports authorized search and archive state; Team uses name/role/relation and offline freshness; Timeline/Audit respects source visibility; Sync shows per-action status and conflicts. Detailed tokens, component states and responsive rules are in [05 UI design](05_UI_Design_System.md).

**Offline team acceptance:** a caregiver who has a valid cached roster and offline access must see the same authorized roster after disconnect, with a freshness timestamp and no management actions. A successful reconnect replaces it; revoked access clears it. No cached roster → explicit unavailable state, never a misleading empty team.

**Offline medication acceptance:** after durable queue save, display TAKEN/SKIPPED — pending sync, show last confirmed status, suppress duplicate Taken/Skipped/claim/correction CTAs and provide a review link. A failed storage write must not show success. Reconnect confirms or rejects individually; conflict shows authoritative state and review reason. Discard only after explicit confirmation.

### 8. Acceptance and constraints
See QA plan and 78-finding remediation matrix. Must prove authorization through every access path, dose uniqueness, atomic transitions, replay recovery, no sensitive payload leakage, unknown SOS values and all failure cases. Proposed NFR targets: 99.9% monthly availability, API p95 <500ms for indexed metadata reads at 100 concurrent active users/tenant test cohort, reminder processing p95 <60s when dependencies healthy; alert on >5min lag. RPO 15 min / RTO 4h, validate in staging; no delivery guarantees during outages. Accessibility WCAG 2.2 AA target, keyboard navigation, visible focus, labels, status not color-only; emergency UI readable on mobile. Limits and targets pending owner approval.

#### Core release acceptance criteria (retained and updated from original FSD)
| ID | Given / when | Then |
|---|---|---|
| AC-01 | Document-required task completed without valid evidence/reason | 422 COMPLETION_DOC_REQUIRED; state unchanged |
| AC-02 | Expired invite redeemed during tombstone retention | 410 INVITE_EXPIRED; no new membership |
| AC-03 | User in two groups uploads to one group | Only authorized target-group vault and timeline change |
| AC-04 | Caregiver requests private document via list, direct content, linked task, timeline or events | No restricted metadata or bytes; documented access denial, no existence disclosure |
| AC-05 | Revoked offline caregiver replays queued action | Reject 403 NOT_GROUP_MEMBER; no record mutation; purge group cache |
| AC-06 | Offline caregiver opens Team with valid roster | Authorized roster retained read-only with freshness label |
| AC-07 | Offline dose acknowledged twice or conflicting remote update | One active pending action; no duplicate CTA; canonical state reconciled |
| AC-08 | User switches groups with different roles | All reads, actions and caches scoped to selected membership |
| AC-09 | User omits blood group, DOB or doctor phone | Unknown values; no fabricated defaults |
| AC-10 | Two workers generate same scheduled dose | One active slot; no duplicate reminders |

See [06 QA and traceability](06_QA_Traceability_Verification.md) for all 78 original audit findings and additional tests.


---

## CareCircle v2.2 — Technical architecture & database schemas

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

### 1. Architecture and invariants
Retain React/TypeScript Vite PWA, Node/Express modular monolith, MongoDB/Mongoose replica set, Redis Socket.IO adapter, BullMQ, private S3. Select Express as baseline; use supported pinned versions, lockfile and dependency scans. MongoDB authoritative; Redis cache/jobs are reconstructible, never authorization source of truth. Domain modules identity, membership, tasks, medications, vault, timeline, notifications, privacy. API handlers validate runtime DTO, authenticate session, resolve resource group, authorize predicate, execute service transaction, return canonical DTO. Never trust client groupId or actorId; compare to resolved group. Worker principal explicit SYSTEM with job identifier. Use strict schemas, reject unknown fields, ObjectId refs, date-only strings for DOB/doc dates, UTC Date for instants. `id` string wire mapping to `_id`. No raw DB objects returned.

#### Component responsibilities and read/write boundaries
```mermaid
flowchart TD
  UI[React PWA / IndexedDB] --> API[Express REST API]
  API --> AUTH[Session and group authorization]
  AUTH --> DOMAIN[Domain services]
  DOMAIN --> DB[(MongoDB authoritative state / outbox)]
  DOMAIN --> STORAGE[(Private S3 via upload and content gateway)]
  DB --> PUB[Outbox publisher]
  PUB --> SOCK[Authorized Socket.IO user rooms]
  SOCK --> UI
  DB --> REC[Durable job reconciler]
  REC --> REDIS[(Redis / BullMQ)]
  REDIS --> WORK[Version-checked workers]
  WORK --> DB
```
Client-side state is a projection, not authorization. Account/group-scoped roster snapshots and pending mutation overlays are read models, not additional clinical records. Store confirmed dose data separately from local pending intent. Redis is reconstructible; the database is authoritative. See §4 for transactional write boundaries.

### 2. Schema catalog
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
| job_execution_records | jobKey!, groupId!, jobType!, resourceId!, assignmentVersion?, scheduleVersion?, dueAt!, status:PENDING/RUNNING/DONE/SUPERSEDED/FAILED, attempts!, nextAttemptAt?, leaseUntil? | deterministic unique jobKey; reconciler rebuilds Redis |
| privacy_requests | userId!, groupId?, type:ACCESS/EXPORT/RECTIFY/DELETE/WITHDRAW, status!, requestedAt!, resolvedAt?, evidenceRef? | restricted privacy staff, retention policy |

### 3. Indexes (candidate baseline; measure in staging)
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

### 4. Transaction and concurrency rules
Use Mongo replica-set transactions with retry for transient conflicts, majority write concern. For each sensitive group write, conditionally increment group authFence on same group document with membershipVersion and ACTIVE status after reading active membership; membership/consent changes update same group document and increment membershipVersion. This intentionally serializes writes per group, acceptable small groups; load-test contention. Recheck current membership within transaction; stale cache cannot grant access. For reads and delivery consult authoritative current membership (primary reads; revocation boundary = authorization decision, already transmitted data cannot retract). Idempotency lookup AFTER authorization; compare canonical request hash, key reuse mismatch 409; store response reference and original version in same transaction; for changed access return 403. Idempotency retention 30d, queue max age 7d; no secret replay for invite/auth/upload URLs; special fresh authorization and reissue only if permitted. Do not retry non-idempotent requests automatically. CAS on expected version and state/assignee/assignmentVersion; 409 returns safe current version and authorized representation; no client clock LWW. Parent task version used for checklist/note. PRN transactions also increment medication generationFence to serialize cooldown evaluation. Every mutation writes domain, audit, relevant timeline, notifications and outbox atomically. External S3, Redis and push not in Mongo transaction: durable state machine/outbox reconciler. Mongo transaction retry must not send external effects. Use bounded retry and 503 after exhaustion.

#### Client read-model and queue integration
- Authorized snapshot contains group/member versions, minimal roster, SOS, current-week/overdue tasks, active regimens and daily doses. Persist only permitted fields in the current account/group partition; replace atomically, not append blindly.
- A pending acknowledgment is keyed by account, group and dose ID. Read model = canonical server dose plus presentation overlay derived from the queue. Do not mutate canonical dose version or status merely because a queue write succeeded. Pending/sending/retry prevents duplicate dose actions.
- Team renders last authorized roster when offline within permitted cache lifetime. No offline mutation to membership, no cache of invitation secrets. Missing snapshot is distinct from empty team. Revocation and account changes invalidate cache, in-flight reads and pending presentation state.
- Current React prototype uses an in-memory roster, a local synthetic domain engine and IndexedDB for queued writes; durable roster persistence and actual backend transactions are required production work, not implemented features.

### 5. Jobs and recurrence
BullMQ Redis is transport, job_execution_records durable intent. jobKey = type/resource/assignmentVersion/scheduleVersion/slot (hash for BullMQ ID). Reconciler every minute reconstructs missing queue jobs, leases stale RUNNING jobs, flags lag. Exponential retry with jitter (1s–5min, max 8 attempts then FAILED + alert; reconciliation operator requeues). Worker reads authoritative versions and membership, CAS state and durable execution record; stale jobs mark SUPERSEDED. All worker writes transactional + outbox. Generate rolling 48h every 6h and immediately on create/edit; deterministic slot upsert, serialize generation with regimen version/fence; no duplicate future slots. On stop/edit commit, mark future unresolved logs CANCELLED/superseded and invalidate jobs; worker checks version before transition and delivery. No guaranteed recall of already sent pushes, display canonical state on open. Reconcile unresolved past dose threshold even if reminder failed; missed = unconfirmed. Separate push provider status. Handover SLA and reminder jobs per assignment/schedule version, start and overdue jobs per FSD; cancellation terminal. Outbox publisher leases, retries, dedupes via eventId, recomputes recipient authorization. Redis adapter does not provide durable replay; use snapshot protocol 03/04. S3 cleanup daily + retry; restore/purge race guarded by transactional claim and object version. Retention purge jobs do not delete metadata before audit/privacy policy permits.

### 6. Deployment and operations
Separate staging/prod accounts, Mongo replica set transactions, Redis TLS/auth and separate namespaces/instances for queue vs cache; configure queue noeviction, persistence and alerts. S3 private with block public access, encryption and strict IAM, staging lifecycle. API behind TLS, sticky routing if polling enabled, socket reconnect support. CI validates contract schemas, migrations, indexes and negative authorization tests. Metrics: API p95/errors, transaction conflicts, job lag/retries, outbox age, sync conflicts, S3 quarantine, denied access; no PHI labels. Daily encrypted backups + point-in-time restore, restore drills quarterly; rebuild jobs from authoritative records and reconcile missed states before enabling reminders. Define on-call runbooks, service outage banners, RPO/RTO per FSD. No production release until measured targets and security/privacy sign-off.


---

## CareCircle v2.2 — REST API & real-time events contract

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

Normative wire schemas: [OpenAPI](../contracts/openapi.json) and [AsyncAPI](../contracts/asyncapi.json). `/api/v2` breaking version; original v1 not deployed assumed. JSON UTF-8, id=24 hex ObjectId, timestamp RFC3339 UTC, date-only YYYY-MM-DD. Unknown request fields rejected. Server ignores client actor/role/group claims; resource group resolved server-side. All protected routes use bearer JWT (15 min) plus current session; all mutations except public identity/auth require UUID Idempotency-Key (auth has separate rotation rules); existing resource updates require `If-Match: "<version>"`; assignment actions additionally require assignmentVersion in body. Returns current authorized DTO with version, or 204 for commands with no resource response; 201 creates; 202 async upload/approval/exports; JSON page `{items,nextCursor}`. Cursor signed, bound to group/user/filter and timestamp+id; limit 1–100 default 20. No raw password hashes, token hashes, storage keys or audit data in standard DTOs. Error `{error:{code,message,details,requestId}}`; details only authorized current version/state, never secrets. `X-Request-Id` echoed. Cache-Control no-store for health/auth responses. Request timeouts and retry in 04.

### Endpoint inventory and guards
OpenAPI lists methods, paths, DTOs and status families. FSD §2 controls resource ownership beyond roles; groups route uses current membership, account endpoints current session. Public auth only register, verify, login, refresh, password reset request/confirm; MFA proof supplied at login or challenge. Invite redemption uses token in body rather than URL (v1 migration). Access errors 401/403; unknown IDs 404 (nonmember existence not disclosed; known revoked group replay 403); 409 state/version/idempotency conflicts; 410 expired invite tombstone; 422 business validation; 429 throttling; 503 transient dependency unavailable.

| Domain | Endpoints relative to /api/v2 | Guard / result |
|---|---|---|
| Identity | POST auth/register, verify, login, refresh, logout, logout-all, password-reset/request, password-reset/confirm; POST auth/mfa/enroll, auth/mfa/confirm | verified login, session rotation, privileged MFA; no identity enumeration |
| Groups | GET/POST groups; GET/PATCH groups/{groupId}; GET/PUT groups/{groupId}/emergency-contacts; GET groups/{groupId}/members | list only own; create policy; A/F edits; contact replacement versioned |
| Membership | GET/POST groups/{groupId}/invites; DELETE groups/{groupId}/invites/{inviteId}; POST invites/accept; GET groups/{groupId}/redemptions; POST groups/{groupId}/redemptions/{redemptionId}/decision; PATCH/DELETE groups/{groupId}/members/{userId}; POST groups/{groupId}/leave; POST groups/{groupId}/transfer-admin | A manage, leave self, atomic last-admin and use count; token once, listing never secret |
| Tasks | GET/POST groups/{groupId}/tasks; GET/PATCH tasks/{taskId}; PATCH tasks/{taskId}/assign; POST tasks/{taskId}/respond, complete, cancel, correct; PATCH tasks/{taskId}/checklist/{itemId}; GET/POST tasks/{taskId}/notes | FSD §2, version + assignment guard; conditional completion, valid links |
| Medication | GET/POST groups/{groupId}/medications; GET/PATCH medications/{medId}; PATCH medications/{medId}/stop; POST medications/{medId}/prn-logs; GET groups/{groupId}/medication-logs; POST medication-logs/{logId}/claim, release, ack, correct | schedule revision, slot CAS, PRN warning acknowledgement, late/skip reasons |
| Vault | POST groups/{groupId}/documents/presign-upload; GET upload-sessions/{uploadId}; POST upload-sessions/{uploadId}/validate; POST groups/{groupId}/documents; GET groups/{groupId}/documents; GET documents/{docId}; GET documents/{docId}/content; PATCH documents/{docId}/sharing; DELETE documents/{docId}; POST documents/{docId}/restore | uploader session + validated object; metadata commit; gateway streams authorized bytes; no v2 direct presigned GET |
| History/SOS | GET groups/{groupId}/timeline, audit-logs; POST groups/{groupId}/emergency-notes | source-filtered timeline; audit A/F; manual note by A/F |
| Notifications | GET notifications; POST notifications/{notificationId}/read; POST devices; DELETE devices/{deviceId} | current user only; current source authorization; revoke device on logout |
| Sync/privacy | GET groups/{groupId}/snapshot; POST privacy-requests; GET privacy-requests; GET privacy-requests/{requestId} | snapshot scoped, current membership; own privacy requests; staff process outside user API |

### Real-time protocol
Socket.IO handshake auth token, verify issuer/audience/session/MFA, join only server-managed `user:{userId}` and internal per-session room. No client join/group-room subscriptions. Every emission resolves current authorized audience and current session; no clinical free text, titles, names, dose status or file URLs in socket event. Generic `state:invalidated` contains eventId UUID, schemaVersion=2, eventType (domain enum), groupId, aggregateType/id/version, occurredAt, actorType, optional actorId (omit if unnecessary), correlationId. Resource-specific event only if recipient can currently read source; access lost receives coarse GROUP_SCOPE_CHANGED (group id, group version; no revoked resource details), group removal receives `access:revoked` minimal group ID via current user's room, including formerly authorized user, not group payload. No arbitrary client→server events except authenticated heartbeat/reauth transport; client mutations REST only. Expired token disconnect at TTL; reconnect with refresh, no stale-room rejoin. Session-specific disconnect on logout; logout-all all sessions. Socket rate limits and origin allowlist.

Every mutation creates outbox event in same transaction. Publish at least once, duplicate possible, not durable socket delivery. Publisher may retry after emit crash. Client dedupes eventId (bounded LRU), records aggregateVersion for invalidations, never applies state patches from events. All invalidations coalesce a new authorized fetch. On version gap, reconnect, app focus, network return, or every 30s while active, fetch snapshot. No event replay guarantee; full authorized snapshot fallback is normative. Snapshot read uses Mongo snapshot read transaction: group/member versions, members (authorized minimal roster, max 100), SOS, open tasks this week (and overdue), active meds, today logs, serverTime, snapshotId; bounded data, if over limits return paginated resource reads with version fence/retry. Snapshot includes no private document content; vault/timeline/audit separately refreshed with authorized query. Client subscribes before snapshot, buffers invalidations during fetch, discards stale responses via request generation, reruns if buffered invalidation or group version changed; repeat until stable with debounce/backoff. Cache replacement atomic, remove missing resources. Refresh access on group switch. Reconnect reauth -> snapshot -> replay per aggregate -> fetch again; revoke clears group cache and rejects queued writes, notifies user without PHI. Missed alerts family/admin only, task alerts assigned/creator as specified; notification inbox authorized at fetch, generic push. Outbox records eventType; AsyncAPI describes invalidation and revocation envelope, not invented per-event clinical payloads.

#### REST / event / offline integration rules
| Action | Request / query | Authoritative follow-up |
|---|---|---|
| Open selected patient | GET groups/{groupId}/snapshot | Authorized minimal roster and current state; retain snapshot freshness |
| Open Team online | GET groups/{groupId}/members | Authorized names/roles/relationships only; offline uses cached snapshot |
| Mark scheduled dose | POST medication-logs/{logId}/ack | Current canonical dose DTO; invalidate authorized viewers |
| Offline Taken/Skipped | Queue same ack operation, UUID key and expected version | Pending UI only until canonical response; no duplicate actions |
| Task note/checklist | POST tasks/{taskId}/notes or PATCH tasks/{taskId}/checklist/{itemId} | Task version and assignment precondition; authorized refetch |
| Group role/removal | PATCH/DELETE groups/{groupId}/members/{userId} | Membership version, scope invalidation or access revocation |
| Document sharing/archive | PATCH documents/{docId}/sharing or DELETE documents/{docId} | Refresh authorized vault, task links and timeline; no restricted clinical payload |

The client must not fabricate a socket update on local queue save. On reconnect, reconcile authorization and snapshot before replay, then reconcile the final canonical state. A pending display is not a server status enum. For a 403 revoked-group response, drop protected cached data and redact failed mutation details. For 409/422, show safe authoritative information and explicit review. A duplicate queue action is prevented in UI and by client queue guards; the server independently enforces idempotency and state/version constraints.

### Domain event catalog
GROUP_CREATED, GROUP_PROFILE_UPDATED, GROUP_SCOPE_CHANGED, MEMBER_JOINED, MEMBER_REMOVED, MEMBER_ROLE_CHANGED, INVITE_UPDATED (A only), TASK_CREATED, TASK_UPDATED, TASK_ASSIGNED, TASK_ACCEPTED, TASK_DECLINED, TASK_STARTED, TASK_CHECKLIST_UPDATED, TASK_NOTE_ADDED, TASK_COMPLETED, TASK_CORRECTED, TASK_CANCELLED, TASK_OVERDUE, TASK_SLA_ESCALATED, MEDICATION_CREATED, MEDICATION_UPDATED, MEDICATION_STOPPED, DOSE_GENERATED, DOSE_REMINDER, DOSE_STATUS_CHANGED, DOSE_CLAIM_CHANGED, DOSE_MISSED_ALERT, DOSE_CORRECTED, DOCUMENT_UPLOADED, DOCUMENT_ARCHIVED, DOCUMENT_RESTORED, DOCUMENT_VISIBILITY_CHANGED, TIMELINE_ENTRY_CREATED, EMERGENCY_CONTACTS_UPDATED, EMERGENCY_NOTE_CREATED, NOTIFICATION_CHANGED. Document privacy change uses group scope invalidation for users losing access and ordinary resource invalidation for users retaining access. Timeline events inherit source authorization. System actor has no fabricated user ID. No client-side role filtering as security boundary.

### Error catalog
| HTTP | Codes and action |
|---|---|
| 400 | INVALID_REQUEST, INVALID_CURSOR, INVALID_ID: correct input |
| 401 | TOKEN_EXPIRED, INVALID_TOKEN, SESSION_REVOKED, MFA_REQUIRED: refresh once or sign in |
| 403 | NOT_GROUP_MEMBER, INSUFFICIENT_GROUP_ROLE, FORBIDDEN_RESOURCE_OWNER, CAREGIVER_DOC_RESTRICTED, CONSENT_REQUIRED: reject and purge unauthorized local data |
| 404 | RESOURCE_NOT_FOUND, INVITE_NOT_FOUND: no existence leak |
| 409 | VERSION_CONFLICT, ASSIGNMENT_CHANGED, DOSE_ALREADY_RESOLVED, DOSE_CLAIMED, INVITE_USED, LAST_ADMIN_REQUIRED, DUPLICATE_MEMBER, IDEMPOTENCY_KEY_REUSED, UPLOAD_STATE_CONFLICT, PRN_WARNING_ACK_REQUIRED: show authorized current state, reconcile |
| 410 | INVITE_EXPIRED, DOCUMENT_PURGED: cannot retry |
| 413/415 | FILE_TOO_LARGE, UNSUPPORTED_MEDIA: choose valid file |
| 422 | COMPLETION_DOC_REQUIRED, INVALID_DOCUMENT_LINK, SKIP_REASON_REQUIRED, DECLINE_REASON_REQUIRED, LATE_REASON_REQUIRED, INVALID_SCHEDULE, INVALID_TRANSITION, CHECKLIST_CONFIRMATION_REQUIRED, VALIDATION_FAILED: explicit correction |
| 429 | RATE_LIMITED: Retry-After |
| 503 | DEPENDENCY_UNAVAILABLE, TRANSACTION_RETRY_EXHAUSTED: retry same key with jitter |


---

## CareCircle v2.2 — Security, privacy, offline sync & operations

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

### 1. Threat model and identity
Threats: cross-patient IDOR, malicious insider/caregiver, stolen device/token, invite guessing, stale session/caches, file spoofing/malware, races and notification leakage. Deny by default. Verify JWT signature/alg allowlist/issuer/audience/exp/nbf, sub and sid; token contains no group roles/email/PHI. Authoritative Mongo session active and account epoch checked for every protected request and socket delivery; revocation immediately prevents new authorization decisions; in-flight bytes cannot be recalled. Access TTL 15m; refresh cookie HttpOnly Secure SameSite=Strict narrow path /api/v2/auth; 30d absolute family expiration. CORS exact origins, credentials only on first-party origin; Origin/CSRF checks for cookie endpoints. Rotate high entropy refresh token hash atomically, consumed-token hash retained until expiry. Browser single-flight refresh across tabs via Web Locks/BroadcastChannel; concurrent reuse within 5s returns 409 REFRESH_IN_PROGRESS without issuing secret; retry with newly set cookie, otherwise sign in. Outside window revoke family and sockets; cannot reliably distinguish theft during grace, documented tradeoff. Logout current sid, logout-all epoch bump; clear cookie and local state. MFA enrollment recovery codes hashed, admin MFA recent within 12h (sensitive membership/security operations require step-up within 10m). Argon2id calibrated to infrastructure, minimum 12 chars password max 128, breached password screening, generic auth errors, per-IP/identifier rate limit and exponential throttling; verified contact challenge/reset 10m single-use, no enumeration. Contact changes reverify and notify old channel; recovery requires verified identity or support-reviewed proof. No production test credentials.

### 2. Authorization and privacy
Read membership from authoritative primary; Redis cache only UI/performance hint, never sufficient to grant access. Transaction fence per TDD; membershipVersion increments on mutations; no stale cache repopulation as authority. Every resolver verifies group, resource visibility, current membership, role, ownership; query predicates before pagination/search/count; reject cross-group refs. All source-derived entries inherit source authorization; if source missing/archived, deny except authorized archive/audit views. Events and push reauthorize current audience; no unrestricted clinical group room. Invite secret 32 random bytes base64url, SHA-256 hash, constant-time comparison, verified intended contact binding or admin approval for capped invite, rate limit per IP/user/token hash, redact request body. Admin-only invite list no token. Audit access/permission changes/downloads/corrections/exports; append-only writer identity and independently retained integrity-protected archive. Log request ID, operation, result, safe entity IDs; no token, signed URL, diagnosis, notes, patient names, contacts, file names or arbitrary before/after dumps in telemetry. Audit metadata allowlist action-specific changed field names, versions, reason codes, role transitions; detailed clinical history separate authorized domain revisions. Push generic text only, no diagnosis/medication/title; register token per session and revoke on logout; provider invalid token cleanup.

Patient consent/authority record before data entry: notice version, recorded authority, scope, patient/representative identity and review; verify legal authority when needed. Withdrawal freezes further access/sharing unless reviewed legal retention obligation; notify privacy staff and revoke group sessions/cache. Data requests verified, tracked and exported securely with short-lived authenticated access; corrections append history; deletion/retention review includes backups, files, logs and invites. Proposed retention: archived file 30d; invite tombstone 30d; idempotency 30d; queue 7d; other health/audit/backup retention must be explicitly approved by legal/privacy owner before production (not a legal compliance claim). No indefinite retention by default. Incident response: contain, revoke, preserve evidence, assess affected groups, notify as required by applicable law. No real patient data in prototype/test. Threat-model sign-off and jurisdiction-specific review required.

### 3. Secure file lifecycle
Request upload session with filename only for UI, expected MIME/bytes/checksum SHA-256, linkedTaskId/assignmentVersion if needed. S3 private staging object random key (no user filename/PHI). Prefer presigned POST policy exact key, content-length-range and content-type/checksum condition; TTL 5m. Session bound to user/group and unique key; recheck authorization on validation/commit. HEAD verifies size/checksum/object version; sniff signature and parse safely, antivirus sandbox, reject polyglot/malicious content, quarantine until clean. Copy validated exact version to immutable private key with restricted write permissions; never expose staging; repeated upload to staging cannot alter committed bytes. Commit consumes session with unique doc per upload, writes document/timeline/audit/outbox atomically. Retry status lookup on lost response; orphan cleanup after expiry, reconcile abandoned copy. Gateway `GET /documents/{id}/content` authorizes current session + visibility + archive status before streaming, safe content-disposition attachment or isolated preview origin, nosniff, no-store, no public URLs. Already downloaded bytes not retractable; no new streams after revocation authorization boundary. Archive immediate denial, restore before purge while no deletion lease; after 30d delete exact object versions (unless legal hold), audit tombstone. S3 versioning and backups retention reviewed; no unbounded file copies.

### 4. Offline synchronization
IndexedDB partition keyed by account and group; schema version; minimal read cache only (SOS, week tasks, active regimen, daily logs, authorized current-group roster with name/role/relation and ID/version only). Offline roster is read-only and stamped with snapshot freshness; never fetch live roster while offline or cache invite secrets, credentials or contact identifiers. Queue record `{idempotencyKey, userId, groupId, operation, targetId, payload, expectedVersion, assignmentVersion?, clientOccurredAt, enqueuedAt, state, attempts, nextAttemptAt, lastError?}`. Never store bearer/refresh tokens, S3 blobs, private doc metadata or audit in service-worker cache. App shell only cached, API network-only. Device lock and local cache expiry <=24h after last online session validation; no access after session expiry unless explicitly approved offline unlock policy (default lock after 15min without refreshed session; emergency access tradeoff reviewed). Queue durable 7d, expired commands marked needs-review, never silently applied. Encryption at rest using platform-protected keys where supported, not a claim against XSS/shared browser profile. Account switch/logout locks and purges local cache and queue with confirmation if pending; no cross-account replay. On reconnect auth first, check groups, purge revoked cache, show rejection count without clinical contents. Logout offline cannot revoke server instantly; lock locally and revoke on next authenticated online interaction; no claim of immediate remote logout. Local copies cannot be remotely erased offline. Browser multi-tab lock coordinates queue, BroadcastChannel invalidates cache. Reconnect sequence in 03. Pending dose actions displayed on the dose card as an explicitly unconfirmed local overlay scoped by user, group and dose ID; PENDING/SENDING/RETRY block duplicate actions. Confirmed dose and version are unchanged until acknowledged. On discard, rejection or acknowledgement remove overlay and render authoritative state; surface rejected action for review. FIFO per aggregate; use expectedVersion updated only if predecessor acknowledged and no external changes; if conflict, block dependent operations, preserve actionable failure. States PENDING/SENDING/ACKNOWLEDGED/RETRY/REJECTED/NEEDS_REVIEW; recover abandoned SENDING as retry same key. Network/429/503 retry with jitter, respect Retry-After; 401 single refresh, 403 reject, 409/422 user review. Re-fetch canonical state after replay. Never automatic dose retry with a new key. Explicit discard requires user confirmation, not silent loss.

#### Offline client state presentation and recovery
| State | UI and data handling |
|---|---|
| Online / authorized | Render canonical snapshot and last successful sync; allowed writes use API |
| Offline / valid roster | Show cached authorized team read-only with stale label; no invite, role, remove or leave controls |
| Offline / no valid cache | Show unavailable/locked state and reconnect guidance; never represent absence as a real empty roster |
| PENDING/SENDING/RETRY dose | Display local intended status and last confirmed status; disable competing actions; link to Sync |
| ACKNOWLEDGED | Clear overlay only after server confirmation; refresh authoritative dose |
| REJECTED/NEEDS_REVIEW | Show canonical state and review reason; no silent overwrite or reapplication |
| Discard | Explicit user confirmation; remove overlay, restore canonical view; cannot undo actual administration |
| Revoked/expired access | Lock or purge protected data and reject affected replay; no stale access grant |

Offline state does not guarantee current permissions or medication administration status. Native IndexedDB storage, cache lock, restart recovery and multi-tab isolation are production release tests. The prototype cannot guarantee server revocation while disconnected.

### 5. Dependency failure matrix
| Dependency failure | Safe behavior | Recovery |
|---|---|---|
| MongoDB unavailable | 503, no authorization/writes, stale UI visibly labeled | restore/majority primary, reconcile jobs |
| Redis/cache outage | authoritative DB read, no untrusted access | invalidate/rebuild cache |
| Redis queue/outbox outage | domain commit only if durable intent exists; delayed alerts banner | reconciler reconstructs, lag alert |
| Worker crash / duplicate | lease retry, versioned CAS, deterministic job keys | reconcile unresolved doses and tasks |
| S3 timeout / invalid file | pending/quarantine; no committed doc | same session status/retry, orphan cleanup |
| Socket loss | invalidation not delivered, UI reconnect indicator | snapshot before replay, focus/poll refresh |
| Push unavailable | inbox authoritative, no guarantee of reminder | retry transient, remove invalid token, generic outage warning |
| Client timeout after commit | same idempotency key | canonical result or safe current state |
| Clock skew | server time authoritative, actual reported time bounded | review late entries, NTP monitoring |

API read timeout 10s, normal mutation 15s, file transfer separate 120s configurable; exponential backoff 1–60s jitter, max 5 interactive attempts; durable workers retry 8 then alert. Backpressure 429/503, circuit breaker for provider failures, no false success. Queue backlog/notification lag visible in operations dashboard. NFR and disaster recovery in 01/02. TLS all external/internal connections, encryption at rest Mongo/Redis/S3/backups, least-privilege service IAM, managed secrets and rotation, key rotation with overlap, CSP no unsafe inline production, XSS escaping, CSRF, dependency/SBOM scans, vulnerability patch SLA and security tests. Production deploy requires legal approval, verified restore, security test and documented load target results.


---

## CareCircle v2.2 — UI/UX design & interaction specification

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

### Scope and decisions
Responsive web application, not a native mobile design. The consolidated PRD/FSD, permissions, API/event contracts and domain model remain authoritative. The v2.1 offline fixes are required behavior across all screens. The UI redesign is a presentation-only iteration; it introduces no new patient capabilities. Existing demo identity and connection controls remain explicit testing affordances. No production branding was supplied, so the visual palette and typography below are proposed defaults.

### Design tokens
- Canvas #F5F7FA; surface #FFFFFF; ink #172D35; secondary text #566773; border #DCE4E9.
- Primary teal #087B70; confirmed green; amber for pending synchronization; red accent reserved for emergency/error contexts. Text labels accompany status colors.
- System sans-serif with Inter if locally installed; 14px base, 34px page title (28px mobile), 18px section heading, 12px secondary text. No external font dependencies.
- Spacing increments 4/8/12/16/20/24/32px. Cards use 16px radius; input and button radius 9px. Visible keyboard focus outlines, labelled form controls, descriptive status labels, active navigation via aria-current. No formal accessibility certification.

### Screen patterns
| Screen | Layout and primary workflow |
|---|---|
| Overview | Patient switcher, access context, three summary metrics, SOS card with freshness and unknown data, shortcuts, notification panel. |
| Handovers | Assignment and execution badges, checklist and notes, permitted actions and existing completion modal. |
| Medications | Dose tracker is first in reading order; regimen cards adjacent on desktop, below on narrow screens. Taken/Skipped pending overlay and review links remain intact. |
| Vault | Search authorized titles, archive filter, document cards, privacy status and allowed actions; offline and no-results states. |
| Team | Member initials, role, relationship and self label; cached team available offline with timestamp; management online only. |
| Timeline | Chronological entries and role-authorized audit panel; existing offline empty state. |
| Sync | Existing per-mutation queue and demo scenario controls; clear pending/rejected outcomes. |

### Responsive and interaction rules
At desktop widths use a sticky sidebar and patient selector, two-column overview and medication content. Below 1120px, content columns stack. Below 740px, navigation wraps, actions wrap, and cards adapt to available width. At 360px or less, stats and SOS fields stack. Existing modal forms, busy-state button disabling, validation messages and permission guards remain. The prototype still uses a synchronous in-memory snapshot; a production skeleton/loading state must be connected to actual API loading rather than simulated as a finished backend feature. No clinical advice, emergency dispatch, real notifications or binary uploads are implemented.

### Shared component and screen-state requirements
| Component | Normal | Loading / empty | Failure / restricted |
|---|---|---|---|
| Patient switcher | Patient name and current role; authorized list only | Load authorized list; no group state | Reject stale selection; hide inaccessible group |
| SOS card | Blood group, allergies, conditions and prioritized verified contacts | Unknown fields explicitly labeled | Offline freshness / lock policy; no fabricated medical values |
| Task card | Type, time, assignee, assignment/execution, checklist and allowed actions | Skeleton; no authorized tasks | Validation and conflict feedback; no unauthorized details |
| Dose card | Canonical status, schedule time, permitted CTAs | Skeleton; no doses for selected date | Pending overlay / conflict review / no duplicate CTA |
| Regimen card | Source, schedule type, prescribed instructions, revision | No recorded regimens | Stop/edit only for authorized roles, clear inactive label |
| Document card | Title/category/date, privacy label, allowed actions | No matching authorized records | Offline unavailable, upload validation/quarantine, no private metadata |
| Team row | Avatar initials, name, role, relationship, self label | Loading; no cached roster distinguished from empty | Cached read-only label or revoked-access state |
| Timeline/audit row | Authorized event, actor and time | No authorized activity | Offline unavailable; audit hidden from R/C |
| Sync row | Pending/retry/confirmed/rejected status, review action | No pending actions | Conflict, storage error, revocation or needs-review |

### Core connected user flows
1. Onboard → choose patient → Overview → SOS or care module. Each page preserves the selected patient and independent role.
2. Handovers → task card/detail → accept/decline → checklist and notes → optional document → completion gate → authorized timeline.
3. Medications → dose card → Taken/Skipped form → online confirmed result or offline pending overlay → Sync review if necessary. Regimen changes are separate online actions.
4. Vault → search/filter → authorized record / upload workflow → visibility or archive action → timeline invalidation. Never expose restricted record metadata in placeholders.
5. Team → authorized roster → online invitation/management where permitted. Offline same cached roster with freshness, no management actions. Revocation clears the roster and patient context.

### Branding and accessibility
The teal/navy palette and system typography are proposed, not an approved final logo system. Logo concepts generated after the UI redesign remain unselected; do not assume a logo was adopted. Keep current prototype branding until a final choice is made. Aim for WCAG 2.2 AA: keyboard-operable dialogs, focus return, accessible names, descriptive errors, live status announcements, no color-only meaning, comfortable touch targets and readable SOS data. These are production requirements; full assistive technology testing is pending.

### Verification and fidelity
Recorded v2.2 browser checks covered seven screens at 1440, 768, 390 and 320 px and the offline roster/pending-dose flows. Test-only mocked queue storage was used. See [06 QA](06_QA_Traceability_Verification.md). The existing UI is a local prototype; true asynchronous loading, authentication, native storage and backend integrations are not demonstrated by its visual design.


---

## CareCircle v2.2 — QA plan, audit traceability & verification

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

### Entry and exit gates
Review the 78-finding matrix against the proposed business rules and approve decisions before production engineering. Each CC row is a required acceptance case; use test ID QA-CC-nnn. Link automated test path, fixture, expected result, actual evidence and defect ID in CI. No Critical/High issue waived without formal risk acceptance by architecture, QA, product and privacy owners. Never test with real patient data. All production tests currently NOT RUN; local model tests recorded separately.

### Test environments and methods
| Layer | Execution and required evidence |
|---|---|
| Contract | OpenAPI 3.1 validator + AsyncAPI 3 validator; generated clients; property-based DTO/enum/conditional tests; schema compatibility diff |
| Domain | Node test runner local model; production service unit tests per state-machine row, table-driven role checks |
| Integration | Real Mongo replica set, Redis/BullMQ, isolated S3 test bucket, Socket.IO multi-node, mock push provider; transaction rollback and index explain evidence |
| Concurrency | Barrier-controlled two independent sessions/worker processes; assert DB rows, versions, outbox and notifications after simultaneous mutation; repeat 100 times |
| Offline | Real browser PWA, IndexedDB, network disconnect, multiple tabs, app restart, session expiry, revoked member, partial failure, stale snapshots; inspect queue and cache |
| Security | Negative API and socket ACL matrix, IDOR/fuzz, session theft simulation, invite rate limits, unsafe file tests, log redaction, threat model and pentest |
| Performance | Synthetic 100-member group and 100 concurrent active users cohort, realistic history/dose windows; report p50/p95/p99, index scans, CPU, job lag |
| Recovery | Kill workers, Redis loss, S3 timeout, Mongo failover; restore backup and reconcile; verify RPO/RTO, no duplicate active slots |
| UX/accessibility | Mobile/desktop, keyboard focus, screen-reader status, text labels, unknown SOS data, stale/pending/confirmed state distinction |

### Critical invariant tests
For each operation, verify response and no unauthorized side effects: (1) group membership/source ownership, (2) no cross-group references, (3) one active slot per medication/instant, (4) at least one group admin, (5) state changes require valid versions and permitted transition, (6) durable outbox and audit in same transaction, (7) no unapproved clinical data through socket, timeline, notification, cache or logs. Test denied requests with correct, incorrect, revoked and missing credentials. Replay keys after revocation and with different payload. Verify no content leaks via error shape or search counts.

### Example adversarial cases
- Setup caregiver assigned to Task A only; private Doc X linked to Task A, shared Doc Y in Group B. Attempt direct view, list/search, timeline, task projection, socket events, upload commit, completion evidence. Expected: no private metadata unless permitted; all cross-group refs denied; caregiver's own private completion evidence permitted by explicit rule without read access.
- Setup two workers generate same 48h interval, then admin stops medication during generation and caregiver acknowledges existing dose. Expected: unique active slot, future unresolved cancelled, historical confirmation preserved, stale jobs superseded; no new authorization to send obsolete reminder after commit.
- Setup offline caregiver pending acknowledgment, revoke membership remotely, reconnect. Expected: cache purged and pending mutation rejected 403, dose unchanged, no clinical content retained in rejection log. Repeat with conflicting dose version (409) and network timeout after commit (idempotent replay).
- Setup single-use invite and two concurrent redemptions/approvals. Expected: exactly one approved membership, no duplicate, audit consistent. Last admin removal concurrent with transfer retains >=1 admin.
- S3 upload mismatch size/MIME/checksum, replace staging bytes between validation and commit, crash after immutable promotion. Expected: commit only validated immutable version, no orphan persists beyond cleanup SLO, no unauthorized object association.

### Release evidence
Required: approved specs and retention policy, schema migration/rollback tests, 78 CC case evidence, complete OpenAPI/AsyncAPI validation, browser integration suite, service failure and restore results, pen-test findings resolved, legal/privacy review, performance and accessibility results, runbooks and monitoring. Prototype evidence alone is insufficient.

### Offline regression gates (current baseline)
| ID | Scenario | Expected |
|---|---|---|
| REG-01 | Caregiver opens Team then goes offline | Same authorized roster; stale timestamp; no membership-changing controls |
| REG-02 | Mark dose taken/skipped offline and save queue | Pending overlay appears immediately; last confirmed status visible; duplicate dose actions suppressed |
| REG-03 | Reconnect after queued action | Pending cleared after server acceptance; confirmed status shown |
| REG-04 | Remote competing dose update | Canonical dose shown; rejected local action flagged for review |
| REG-05 | Discard queued action | Pending overlay disappears; confirmed state and eligible actions restored |
| REG-06 | Revocation while offline | No roster update until reconnect; then revoked group removed, rejected mutation scrubbed |
| REG-07 | IndexedDB write failure | No pending-success display; no action silently lost |

### Responsive and UX regression gates
| ID | Scenario | Expected |
|---|---|---|
| UI-01 | All seven screens at 1440/768/390/320 px | No horizontal overflow; usable navigation and CTAs |
| UI-02 | Keyboard navigation and modal forms | Visible focus, labelled fields, accessible validation and status |
| UI-03 | Switch between patients/roles | Correct context, clear stale modals, authorized data only |
| UI-04 | No roster snapshot or expired offline cache | Explicit unavailable or locked state, not empty team |
| UI-05 | Network/validation/storage errors | No false success, pending writes preserved as appropriate |
| UI-06 | SOS unknown data and offline view | Clear recipient, unknown values and freshness |

### Original 78-finding remediation matrix
Each CC identifier maps to the previous audit. **Specified** means the proposed document baseline addresses the finding; it does not mean production code exists or QA has passed. **Demo covered** means at least the core behavior is exercised by the local model, not all production scenarios. All 78 require production acceptance. Test details below are release gates, not executed backend results.

| Finding | Remediation | Revised source | Required acceptance test | Status |
|---|---|---|---|---|
| CC-001 | Missing endpoints and task notes | 01 §§2–7; 03 endpoints; OpenAPI | Trace all in-scope actions to route and schema; task note persists and emits invalidation | Specified |
| CC-002 | Global role | 01 §2; 02 memberships | Same user admin A and caregiver B sees separate permissions | Specified / demo covered |
| CC-003 | Automatic family access | 01 §3 | Create as family; only creator is member; other account denied | Specified / demo covered |
| CC-004 | Decline lifecycle | 01 §4 | Decline clears assignee and persists history; old version rejects | Specified / demo covered |
| CC-005 | Task state transitions | 01 §4; 02 §5 | Start only accepted tasks; overdue never overwrites terminal/assignment state | Specified |
| CC-006 | PRN | 01 §5; 03 medication routes | Ad hoc log without scheduled slot; no generated reminder; interval warning | Specified / demo covered |
| CC-007 | Schedule anchor/timezone | 01 §5; 02 schedules | Test fixed/interval across midnight and DST, no duplicates | Specified |
| CC-008 | Skip reason | 01 §5; 03 errors | Missing/blank skip reason 422, no mutation | Specified / demo covered |
| CC-009 | Sharing default | 01 §6; 04 §3 | Upload without sharing flag yields private, including completion attachment | Specified / demo covered |
| CC-010 | Recipient permissions | 01 §2 | Recipient can view private docs, cannot act on assignment; family can create | Specified / demo covered |
| CC-011 | Timeline taxonomy | 01 §6; 03 timeline | Onboard and complete errand, verify event types and filter | Specified |
| CC-012 | SOS structured fields | 01 §6; 02 group schema | Unknown/verified values and insurance fields serialize correctly | Specified |
| CC-013 | Data representations | 01 §1; 02 §1; OpenAPI | Contract checks ObjectId, date-only and UTC serialization, no display labels as dates | Specified |
| CC-014 | REST contract | 03; OpenAPI | Schema validate all paths, nulls, required fields and response/errors | Specified |
| CC-015 | Clinical summary provenance | 01 §1/§6 | Summary source shown, no generated lab interpretation | Specified |
| CC-016 | Private document broadcast | 03 real-time; 04 §2 | Capture caregiver socket while private upload; no resource event or metadata | Specified |
| CC-017 | Reconnect recovery | 03 real-time; 04 §4 | Disconnect across mutation, reconnect, snapshot authoritative before replay | Specified |
| CC-018 | Event envelope | 03; AsyncAPI | All event samples validate; groupId/version/UUID required | Specified |
| CC-019 | Out-of-order events | 03 real-time | Deliver newer then older invalidation, UI never regresses | Specified |
| CC-020 | Missing events | 03 catalog; AsyncAPI | Every mutation maps to event/invalidation and refreshes affected screen | Specified |
| CC-021 | Transactional outbox | 02 §4–5 | Kill process before and after commit/publish; no lost state, duplicates harmless | Specified |
| CC-022 | Offline idempotency | 02 §4; 04 §4 | Replay same key same payload once; different payload 409 | Specified |
| CC-023 | Client LWW | 01 §7; 02 §4 | Clock manipulated, stale checklist version rejected | Specified |
| CC-024 | Missed alert audience | 01 §5; 03 | Only A/F receive missed alert, caregiver no notification | Specified / demo covered |
| CC-025 | Notification contract | 02 notifications; 03; 04 | Push/inbox dedupe, revoked recipient cannot fetch | Specified |
| CC-026 | False offline sync | 04 §4; prototype queue | Persist full mutation; no ack on timeout; inspect sync status | Specified |
| CC-027 | Dose uniqueness | 02 §3/§5 | Overlap generation and concurrent upsert yields single active slot | Specified / demo covered |
| CC-028 | Cross-group refs | 01 §2; 02 §1/§4 | All cross-group document/task/medication links rejected | Specified / demo covered |
| CC-029 | Unbounded membership | 01 §1; 02 memberships | At configured cap reject further redemption without corrupting counts | Specified |
| CC-030 | Duplicate memberships | 02 indexes; 01 §3 | Redeem multiple invites concurrently for same user, single active member | Specified |
| CC-031 | Index coverage | 02 §3 | Explain high-frequency filters and compare p95 at target load | Specified |
| CC-032 | Archive retention | 01 §6; 02 §5 | Fake clock 30d; purge bytes, preserve allowed audit; restore race | Specified |
| CC-033 | Med audit fields | 02 medications/logs/revisions | Edit/stop and correct dose; immutable historical snapshots retained | Specified |
| CC-034 | Audit immutability | 04 §2; 02 audit | App writer cannot update/delete audit; unauthorized read denied | Specified |
| CC-035 | Phone identity uniqueness | 04 §1; 02 users | Duplicate normalized verified phone rejected; phone-only allowed | Specified |
| CC-036 | Runtime validation | 02 §1–2; OpenAPI | Invalid enums/negative interval/unknown fields rejected at API and DB | Specified |
| CC-037 | Orphan policy | 01 §§3/6; 02 §2 | Remove assignee, archive linked doc, stop medication; historical references safe | Specified |
| CC-038 | Pagination and search | 02 §3; 03 | Same timestamp pagination no duplicates; visibility filtered before count | Specified |
| CC-039 | Infrastructure models | 02 §2 | Schema/index/migration tests for outbox, idempotency, uploads, jobs, notifications | Specified |
| CC-040 | Concurrent ack | 01 §5; 02 §4 | Two distinct acknowledgments race; one succeeds, other 409 | Specified / demo covered |
| CC-041 | Missed worker race | 01 §5; 02 §5 | Race worker and ack; canonical state correct, obsolete alert resolves | Specified |
| CC-042 | Reminder failure | 01 §5; 02 §5 | Fail reminder, advance 45 min; unresolved dose becomes MISSED | Specified / demo covered |
| CC-043 | Stop medication race | 01 §5; 02 §5 | Stop during recurrence and worker processing; no new valid reminder after boundary | Specified / demo covered |
| CC-044 | Stale assignee | 01 §4; 02 §4 | Reassign while old acceptance/completion arrives; rejected | Specified |
| CC-045 | Stale SLA jobs | 01 §4; 02 §5 | Job with old assignment/schedule version superseded; urgent assignment escalates now | Specified |
| CC-046 | Orphan responsibilities | 01 §3; 02 §4 | Remove caregiver; open tasks unassigned and old jobs superseded | Specified / demo covered |
| CC-047 | Invite concurrent use | 01 §3; 02 §4 | Two approvals single use; only one active membership | Specified |
| CC-048 | TTL 410 | 01 §3; 02 invites | Expire invite, 410 throughout tombstone retention; eventual 404 | Specified |
| CC-049 | Last admin | 01 §3; 02 §4 | Concurrent removals leave >=1 admin | Specified / demo covered |
| CC-050 | Completion validity | 01 §4; 02 §4 | Missing/archived/wrong-group/wrong-assignment doc rejected; valid reason allowed | Specified |
| CC-051 | S3 orphan/retry | 04 §3; 02 uploads | Crash after upload/after commit; same session recovers or cleanup | Specified |
| CC-052 | Correction mechanism | 01 §§4–5; 02 history | Correct task/dose with reason; preserve previous record and alert resolution | Specified |
| CC-053 | Partial sync | 04 §4 | Mixed success/conflict/timeout queue; preserve failed and dependency-blocked items | Specified |
| CC-054 | Dependency failure | 04 §5 | Inject Redis/Mongo/S3/push/socket faults; no false success | Specified |
| CC-055 | Disaster recovery | 02 §6; 04 §5 | Restore staging DB and rebuild jobs without duplicate slots | Specified |
| CC-056 | Fabricated medical defaults | 01 §§3/6; prototype | Omit DOB/blood group/contact; unknown, no invented values | Specified |
| CC-057 | Offline SOS freshness | 01 §6–7; 04 §4 | Offline displays stale time, lock after policy expiry | Specified |
| CC-058 | Prototype integration | README; prototype tests; QA plan | Demo label visible, run real integration tests before release | Specified |
| CC-059 | Caregiver task visibility | 01 §2; 03 | Assigned-only task list/direct reads/counts/events | Specified / demo covered |
| CC-060 | Linked document leak | 01 §2/§6; 04 §2 | Restricted linked doc omitted from bundle metadata | Specified / demo covered |
| CC-061 | Timeline privacy | 01 §6; 03 | Private/archived source invisible to caregiver timeline and events | Specified / demo covered |
| CC-062 | Group switcher | 01 §2–3; prototype | User sees only current memberships; revoked group removed | Specified / demo covered |
| CC-063 | Checklist/upload permission | 01 §2/§4/§6 | Unassigned or pending caregiver cannot edit/upload; linked authorized task works | Specified / demo covered |
| CC-064 | Assignee authorization | 01 §2/§4 | Admin cannot accept on behalf of assignee; recipient denied | Specified / demo covered |
| CC-065 | RBAC cache race | 02 §4; 04 §2 | Interleave cache refill/revocation; new decisions deny; write fence conflict | Specified |
| CC-066 | Socket expiry | 03; 04 §1 | Expired/revoked session disconnected across nodes | Specified |
| CC-067 | Logout access token | 04 §1 | Copied bearer after logout rejected, other session unaffected | Specified |
| CC-068 | Concurrent refresh | 04 §1 | Multi-tab rotation returns 409 grace without new secret; reuse outside revokes | Specified |
| CC-069 | Invite entropy | 04 §2; 02 invites | Random 32 bytes, hash only, rate-limit attempts | Specified |
| CC-070 | Invite secret listing | 03; 04 §2 | Nonadmin denied; admin list excludes raw/hash token | Specified / demo covered |
| CC-071 | S3 cross-group key | 04 §3 | Commit different user/group upload session rejected | Specified |
| CC-072 | Actual file validation | 04 §3 | Oversize, MIME spoof, malware, changed object version quarantined/rejected | Specified |
| CC-073 | URL residual access | 04 §3; 03 | No presigned GET; new gateway request after revoke denied | Specified |
| CC-074 | Offline privacy | 04 §4 | Account switch/revoked access purges partition; expire session; note offline limits | Specified |
| CC-075 | Logs and push | 04 §2 | Inject PHI/token into input; verify telemetry and push redaction | Specified |
| CC-076 | Consent governance | 01 §3; 04 §2 | Consent missing blocks create, withdrawal locks access, verified data request processed | Specified |
| CC-077 | Identity abuse/recovery | 04 §1; 03 | Throttle login/reset, verify contact, MFA for admin, generic responses | Specified |
| CC-078 | Security baseline | 02 §6; 04 §5 | Verify TLS, encryption, least privilege, key rotation, CSP, scans and backup access | Specified |


### Verification, limitations and decisions
#### Previously executed checks (recorded evidence)
- All 78 audit IDs mapped to a proposed remediation and required acceptance test. These are design-level dispositions, not verified production closure.
- Node 22 local model suite: **16 passed, 0 failed** (see ../evidence/domain_test_results.txt). Covers cross-group roles, privacy projections, unknown profile defaults, assigned handover and completion gate, cross-group links, atomic simulated dose competition, idempotent retry, skipped-dose reason, overlapping recurrence, stopped regimen, missed alert recipients, membership removal, last-admin guard, invites, private upload, PRN warning.
- TSX transpilation using locally installed TypeScript: passed. No full npm dependency installation/build or full type-check executed.
- JSON syntax and internal `$ref` resolution: passed on OpenAPI/AsyncAPI. Full standards validators and generated-client compatibility tests not run. Business rules in docs supplement runtime schema conditionals.
- Chromium smoke test via inline HTML in sandbox: dashboard render, accessible group switcher, caregiver document isolation, assigned task isolation, handover acceptance passed; no JS errors in these flows. Browser navigation to file/local HTTP was blocked by sandbox policy; IndexedDB was unavailable in inline page, correctly reported as unavailable and offline writes disabled. Full browser offline/secure-context integration not verified here.

#### Prototype fidelity and limitations
The prototype is a local in-process model, not a real server or security boundary. All fixture state is visible to browser developer tools. It uses synthetic data only, demo identity switching instead of password login, and simulated commands instead of actual HTTP/Socket.IO. A single process serializes commands; this does not prove distributed transactions, real MongoDB uniqueness or worker concurrency. Metadata-only uploads do not touch S3 or verify bytes. No push provider, real file download, auth, MFA, legal consent verification, encryption, service worker, durable outbox, full cache persistence, retention worker or real distributed scheduler. Fixed-time recurrence demo supports IST only; production IANA/DST rules are specified. Scheduler runs on explicit control. Some production workflows are represented only in specs/contracts (e.g., data requests, emergency contact replacement, admin transfer, notification read, full paginated history, direct file streaming). Queue persistence is implemented using IndexedDB but full reload/account-lock policy and multi-tab synchronization require production integration. Reload resets in-memory server, so recovered queued entries require manual review. The standalone preview embeds legacy React solely for isolated demo portability; React source uses separate dependencies. Do not deploy either artifact as-is.

#### Product/architecture decisions proposed without explicit owner approval
- Retain modular monolith; choose Express; MongoDB replica set; authoritative membership checks with group transaction fence (benchmark contention).
- API v2 and minimal per-user invalidation/snapshot protocol rather than replayable clinical events; authenticated file gateway replaces direct presigned GET.
- Assignment/execution split with computed overdue; no admin acceptance override; role/ownership clarified; checklist completion exception explicit.
- Dose reminder delivery separate from adherence; missed means unconfirmed; CAS and corrections; optional claim, no clinical guarantee; PRN interval warning is sourced from recorded instructions.
- Bounded group/array limits, normalized memberships, one linked recipient; hashed invitation tokens, verified target or admin approval. Demo all invitations require approval.
- Unknown medical values are explicit; no invented defaults. Proposed NFR targets, retention periods, MFA and offline lock behavior require product/legal/security approval; health/audit/backup retention not finalized. These decisions may change after stakeholder review.

#### Production gate
No-Go until approved design decisions, actual backend integration, schema migration and validators, authorization tests, 78 acceptance cases, full browser offline suite, load testing, disaster recovery, legal/privacy review, and security testing have passed. No external infrastructure or patient records were accessed.

#### Offline regression verification (v2.1)
TSX transpilation passed; 16 domain tests passed, including cached roster projection and scoped pending dose presentation. Chromium inline HTML with test-only mocked queue storage passed caregiver roster offline/read-only, pending Taken UI and duplicate CTA suppression, reconnect confirmation, pending Skipped and competing remote update rejection. Native IndexedDB integration remains unverified in this sandbox; no production server involved.

#### Latest recorded v2.2 regression results
- 16/16 domain tests passed, 0 failures (prior execution record retained).
- Four offline browser scenarios passed using mocked queue storage; seven screens checked at each of four viewport sizes without horizontal overflow.
- Native IndexedDB integration, production API/S3/Socket.IO/BullMQ, full standards validators, load/security/accessibility tests remain unverified.
- This documentation consolidation does not constitute fresh execution of the earlier browser tests. See [domain test output](../evidence/domain_test_results.txt) and [browser regression output](../evidence/browser_regression_results.txt).

#### Consolidation decisions and unresolved policy
Original v1 endpoints, embedded membership, direct group broadcasts, client-clock LWW and direct presigned views are superseded by the v2 contracts. No API behavior change is introduced. Proposed policy decisions include group limits, 15 MiB interpretation of the old 15 MB limit, 30-day archive/invite retention, 7-day queue, offline lock timeout, admin MFA, consent model, availability targets and authorized archive/sharing rules. They require product/security/privacy approval. Direct denial semantics must preserve the existing API's no-existence-disclosure rule; known revoked-group replay is 403. Any mismatch between prose and machine contracts remains a release blocker. The final logo is not selected.

