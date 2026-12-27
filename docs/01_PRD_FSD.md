# CareCircle v2.2 — Product requirements & functional specification

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

**Authority:** Defines product behavior and permissions. Technical design, REST/events, security/offline and UI documents implement these rules. Any mismatch blocks release. Proposed policy values remain subject to owner and privacy approval.

## 1. Scope and actors
CareCircle coordinates care for a loved one across cities; it records clinician-provided instructions, not diagnosis, treatment, dosage recommendations, or lab interpretation. One group = one recipient. Locale en-IN; default IANA zone Asia/Kolkata; date-only DOB and document date (YYYY-MM-DD); timestamps UTC RFC3339; display local group time. Normalize mobile numbers to E.164; allow emergency short codes 112/108/102 and landline/toll-free formats separately. Verify local numbers before presenting them as patient-specific contacts. No claim of emergency dispatch or guaranteed medication delivery. Do not use CareCircle as sole medication record or emergency service.

**P1 product choices:** ordinary accounts may create groups if they have no existing membership or an active admin/family membership somewhere; an account with only recipient/caregiver roles cannot. Creating a group grants no access to other groups. Group cap 100 active memberships, max 1 linked recipient account, 20 pending invites, 50 contacts, 100 checklist items/task, 20 document links/task. Limits are proposed configurable guardrails. Multiple admins allowed; at least one always required. No medical defaults for missing data. Consent authority required before storing identifiable patient data; see 04. Account recovery and data requests are in scope; clinical services, automatic emergency calls, and clinical advice are excluded.

### Product objectives, personas and release scope
The primary outcome is fewer coordination gaps between geographically separated family members and caregivers, with an accountable handover, one shared medication record, an authorized medical vault and quickly available SOS information. CareCircle is a record-keeping and coordination tool, not a medical decision maker.

| Persona | Primary goal | Main workflow |
|---|---|---|
| Primary admin | Organize a recipient's care and access | Create group, invite members, delegate, review and manage access |
| Family member | Coordinate care from any location | Review upcoming care, assign tasks, record or review doses and documents |
| Care recipient | View and participate in own care | Read care context and SOS, acknowledge doses, upload records |
| Caregiver | Perform assigned responsibilities | View assigned tasks, accept/decline, record checklist and outcome, log doses |

The initial responsive web release covers identity/onboarding, multi-patient group switching, Overview/SOS, Handovers, Medications, Vault, Team, Timeline and Sync (since UI/UX step 17 a status chip in the header with a drawer, not a page). The audit trail is recorded by the server; since UI/UX step 18 it has no screen in the app. Notification inbox and privacy requests are part of the production scope; no new capabilities are implied by visual mockups. Success measures are proposed service and QA gates in §8, rather than invented business KPI targets.

## 2. Permission matrix (deny by default)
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

## 3. Group and identity workflows
- Register with verified email or phone (at least one); normalized unique verified identifiers; pending registration grants no patient access. Login requires verified identifier/password; reset via one-time proof; privileged admin MFA required. User timezone is presentation only, group zone drives dose recurrence. Group creation validates name, consent record and optional recipient DOB/gender/blood group/allergies/conditions; null means unknown, [] means explicitly none known, do not conflate. Gender MALE/FEMALE/OTHER/UNKNOWN. Blood group A+/A-/B+/B-/AB+/AB-/O+/O-/UNKNOWN. Initial emergency directory includes user-confirmed contacts; public short codes clearly labeled.
- Admin creates invite with target role (not admin) and relation label, in one of two kinds (owner rule, 26 December 2026; REST 2.23.0). **A code to share** needs no email address and has 1–10 uses: anyone holding it can ask to join, and every request waits for an admin's approval, also when the code has one use. **An invitation by email** names one or more addresses (up to 50 in one request, which is the size of a request and not a limit on how many people a circle invites; owner decision of 27 December 2026: no daily limit and no limit on pending invitations yet); each address gets its own single-use invitation that only the account verified with that address can use, and that person joins without approval. The server emails each invited person separately: who invited them (display name only), the circle's name, a link and the code; no health details, no other invited person and no member. **One care receiver per circle:** a CARE_RECIPIENT invitation is for one person and is refused (409 CARE_RECIPIENT_EXISTS) while the circle has a care receiver member, a pending care receiver invitation, or a creator who recorded consent as SELF and is still a member (once that creator has left the circle the place is open again; confirmed by the owner on 27 December 2026); the same rule applies when a role is changed and when a request is approved. 72h expiry; cryptographic opaque secret displayed once. Approve/reject pending redemption; repeated same-user redemption returns existing result without consuming another use. Revoke unused invites. Expiration 410 during tombstone retention. Members and role changes are atomic with audit and invalidation. Transfer admin only to active F; may then remove/downgrade previous admin. Last admin guard covers self/other removal, downgrade, account deletion. Remove or ineligible role unassigns all open assignments, increments assignmentVersion and cancels obsolete jobs; notify creator/admin. Bound group size; split membership collection. A recipient role cannot be assigned tasks.

### End-to-end onboarding and switching
Verified account → authorized group creation (creator only) or invitation redemption → approval if required → group membership → patient switcher populated only by authorized groups → selected group snapshot. Clear patient-specific filters, pending modal context and cached selections on switching; never reuse a role or patient context from another group. Offline group switching is disabled in the current prototype; production must not switch to an unauthorized or expired cache. No active membership: show an empty state with only eligible creation or invitation actions.

## 4. Handover lifecycle (CC-004/005/044/045/050)
Use independent assignmentStatus UNASSIGNED/PENDING_ACCEPTANCE/ACCEPTED, executionStatus NOT_STARTED/IN_PROGRESS/COMPLETED/CANCELLED, and computed isOverdue (nonterminal and server now >= scheduledAt + 2h). DECLINED is historical event, not persisted active state; OVERDUE is a filter/derived badge. AssignmentVersion increments on each assign/unassign/reassign, task version increments per mutation. Task type APPOINTMENT/ERRAND/LAB_TEST; title, optional description/location, UTC scheduledAt; checklist, prerequisite docs, requiresDocumentUpload. Server validates https map URLs; no fetch. New task unassigned unless eligible assignee supplied. Each assign creates history and notification; accepted ownership remains until reassignment/cancel. Reassign open tasks resets execution to NOT_STARTED, preserves checklist and notes, records previous assignment. Reschedule increments scheduleVersion; preserves acceptance and checklist; worker recomputes deadlines. No terminal edits; correction appends outcome revision (does not reopen).

| Action | Preconditions | Result |
|---|---|---|
| Create | A/F, valid group links | UNASSIGNED or PENDING_ACCEPTANCE, NOT_STARTED |
| Assign / reassign | A/F, nonterminal, eligible active member other than the current assignee (422 SAME_ASSIGNEE); reassign needs reason 1–500 | PENDING_ACCEPTANCE, NOT_STARTED; assignmentVersion++; reason in history and on the task |
| Accept | exact assignee, eligible role, pending, matching assignmentVersion/version | ACCEPTED; IN_PROGRESS immediately if within 2h of start |
| Decline | exact assignee, eligible role, pending or accepted, matching assignmentVersion/version, nonblank reason 1–500 | UNASSIGNED, NOT_STARTED, assignee null, history DECLINED, notify creator |
| Start worker | accepted, nonterminal, now >= scheduledAt-2h, current versions | IN_PROGRESS |
| Checklist / note | accepted assignee, nonterminal, expected task version | explicit isDone, item modifiedAt/by; first checked item starts task; note append with severity LOW/MEDIUM/HIGH/CRITICAL (LOW if omitted), task note counts per severity |
| Complete | accepted assignee, NOT_STARTED or IN_PROGRESS, current assignment/version | COMPLETED, outcome and timeline atomically |
| Cancel | A or F creator, nonterminal, reason | CANCELLED; invalidate jobs, notify assignee |
| Correct completion | A, completed, reason, current version | append outcome revision and timeline correction |

Completion requires summary 8–2000 chars. If requiresDocumentUpload, at least one committed, nonarchived, clean same-group outcome doc linked to this task and uploaded for this assignment by the assignee, OR noDocumentReason 10–500 trimmed chars; mutually exclusive evidence/reason. For caregiver, own linked outcome may be used as evidence even if private (no view capability implied). Incomplete checklist allowed with explicit confirmation and reason (10–500); never silently skipped. Completion uses server accepted time. SLA due=min(assignedAt+6h,scheduledAt-1h), immediate if in past; once per assignment/schedule version to creator and admins. Reminder at -24h/-2h if accepted and due; omit past reminders on new scheduling except current start transition. Overdue notification once per schedule revision; overdue never overrides assignment/terminal state.

### Handover context and acceptance examples
Each handover includes title, appointment time, hospital/clinic, clinician name if known, location/map link, task-specific prerequisite checklist and authorized historical records. Checklist content is supplied by the care team or clinician (not generated medical instructions). The detail view exposes only actions permitted by the matrix. A declined assignment releases the assignee and preserves its reason in history. When a document-required completion has neither valid evidence nor a valid reason, return 422 COMPLETION_DOC_REQUIRED without altering the task, timeline or audit of successful completion. A task must never move between patient groups.

## 5. Medication regimen and dose state
Only clinician-entered medication name/dosage/instructions/prescriber (or recorded source) are displayed. Store schedule versions; editable fields: name, dosage text, instructions, source, startAt, endAt exclusive, frequency. FIXED_TIMES: unique local HH:mm 1–24; INTERVAL_HOURS: positive integer 1–168, exact UTC anchor; PRN: minIntervalHours 1–168, no scheduled reminder; optional end. No autonomous clinical calculations. Editing/stopping effective immediately at server commit, keep prior history, past unresolved slots remain reviewable. Stopping cancels unresolved future slots and claims. An edit changes only doses still SCHEDULED (owner rule, 27 Dec 2026): a dose whose time is still on the schedule stays, with new wording if name, dosage or instructions changed; one whose time is gone moves to the nearest free new time of the same local day; a future dose with no new time that day is cancelled; one already due stays until recorded. TAKEN, SKIPPED, MISSED and CANCELLED doses never change. Saving without a change creates no revision. Group timezone changes apply to new schedule revisions only. Future occurrence generation uses current revision and stable slot key. Never generate a historical phantom dose without explicit reconciliation. DST gap advances to first valid local instant; overlap uses earlier instant once. UTC interval schedule independent of DST. Zone change confirmation required.

Dose types SCHEDULED/PRN. Dose status SCHEDULED/TAKEN/SKIPPED/MISSED/CANCELLED; reminderState NOT_APPLICABLE/PENDING/SENT/FAILED separately. MISSED means *not confirmed by deadline*, not proven not administered. Worker checks all unresolved scheduled doses at scheduledAt+45m regardless of reminder success; group A/F only alert once. Claim is optional coordination lock for online administration, expires after 5 min, release by claimant, no clinical guarantee. Show current claimant to authorized members. Require online claim/ack confirmation for shared administration when possible; offline logging is record of already performed action, clearly pending, never proof another person has not administered. Claims do not prohibit recording already-performed action by authorized other member; warn and require explicit confirmation. Acknowledgment transitions SCHEDULED -> TAKEN/SKIPPED; MISSED -> TAKEN/SKIPPED with late-record reason. TAKEN/SKIPPED terminal except correction A/F with reason; CANCELLED rejects acknowledgment. SKIPPED needs reason 1–500. Reject future actedAt beyond 2 min clock tolerance or before schedule creation; store reported actual time and server recordedAt, late/offline distinction. Conflicting requests 409, no overwrite. Corrections append history, resolve prior missed alert and send update. PRN creates one log per idempotent command, checks latest reported TAKEN in transaction, warning based only on recorded clinician interval; require warning acknowledgment, never tell user it is safe to take a dose. Simultaneous PRN logs serialize on medication revision. Log correction and timeline/audit use group scope.

### Medication tracker interaction and safety
Daily tracker uses the active recipient's timezone and schedule slots. Each record displays name, prescribed dose text/instructions where authorized, time, actual recorded status, and the permitted actions. Regimen management is distinct from dose acknowledgment. Fixed time examples: 08:00 and 20:00 local slots; interval example: every N hours from the recorded start instant. PRN does not generate scheduled instances. These examples describe recurrence, not medical instructions. When a dose is unconfirmed offline, do not imply that it has not been administered by another person. Pending local acknowledgment is presented according to §7; a correction requires an authorized role and explicit reason.

## 6. Vault, timeline, SOS
Allowed PDF/JPEG/PNG/WEBP; 15 MiB=15,728,640 bytes maximum, nonzero, one file per upload session, multiple docs per completion. User-entered title 1–200, category PRESCRIPTION/LAB_REPORT/DISCHARGE_SUMMARY/SCAN_IMAGING/INSURANCE/OTHER, documentDate YYYY-MM-DD, optional summary <=2000 with provenance USER_ENTERED/CLINICIAN_PROVIDED, default private. Actual file verified, scanned and promoted immutable before commit. Caregiver requires assigned active task and cannot make shared; use private outcome evidence if needed. List/search only authorized metadata; view via authenticated gateway. Archive hides immediately; restore allowed before 30d purge if authorized; purge bytes on schedule unless legal hold; source links become unavailable, do not expose title to unauthorized role. No direct URL stored. Timeline types GROUP_CREATED/MEMBER_JOINED/MEMBER_REMOVED/TASK_COMPLETED/TASK_CORRECTED/DOCUMENT_UPLOADED/MEDICATION_STARTED/MEDICATION_UPDATED/MEDICATION_STOPPED/EMERGENCY_NOTE. Source-based read auth including archive/share changes and task ownership, minimal safe title; historical entries not rewritten, corrections appended. Audit restricted A/F, typed redacted diffs; read access and consent events audited. Stable cursor pagination type/date filters. Emergency notes are manual coordination messages, not emergency dispatch. SOS pinned on home, patient name, verified/unknown fields, structured preferred hospital/insurance/TPA, prioritized contacts and last verification/sync. Editing shows provenance, never silently guesses age, blood group or doctor number. Cache stale warning always when offline; emergency dial links only to actual recorded/verified numbers or labeled public emergency services.

### Document and emergency workflows
Choose an authorized patient → select category/date/title/file → obtain bound upload session → upload → validate/scan → commit → show document only after commit → update authorized timeline. A caregiver upload is tied to an assigned active task; default privacy is false for sharing. Archive removes it from standard views immediately; authorized restoration is conditional on object availability. SOS is reachable directly on Overview without menu navigation and always names the selected recipient. Contacts distinguish primary doctor, preferred hospital, ambulance, insurer/TPA and family; public emergency short codes are labeled separately. Unknown details are shown as unknown.

## 7. Offline and UX
Read cache minimal SOS, open handovers of today and the six days after it (rolling, on the care circle's clock; since 27 Dec 2026, before: up to the end of the week), active meds, daily doses and authorized active-group team roster (name, role, relationship, ID/version); no files, audit, invites, private summaries or access tokens stored in service-worker cache. Partition by user/group, lock on expiry/account switch, purge revoked group on reconnect, explicit logout clears local data after warning about pending writes (04). Cached data can be stale; display last sync. Only LOG_MEDICATION_DOSE, TOGGLE_CHECKLIST_ITEM, ADD_TASK_NOTE may queue; all other writes require online. Replay after auth and snapshot, per operation idempotency key, target ID, group/user, full payload, expected version, client occurredAt. Do not apply speculative dose as confirmed. Immediately show TAKEN/SKIPPED — pending sync on its card after durable queue save, retain the last confirmed status, suppress duplicate Taken/Skipped/claim/correction actions for active pending writes, and link to Sync. Discard or rejection removes pending overlay; rejection shows the authoritative state and review reason. Team roster remains read-only offline with last sync time; invite/role/remove/leave controls require connection. FIFO per aggregate; independent aggregates can continue after a failure, dependent commands blocked until resolution. Retry network/429/5xx; 403/409/422 rejected with reason and explicit retry as new command after user reconciliation. Never discard unacknowledged operations silently. No background medical decisions.

### Current interaction requirements (all supported screens)
Overview provides patient context, SOS and shortcuts. Handovers present assignment/execution badges and contextual actions. Medications prioritize dose tracker above schedule management; Vault supports authorized search and archive state; Team uses name/role/relation and offline freshness; Timeline respects source visibility and groups entries by day (the audit trail has no screen since UI/UX step 18; the server still records it); Sync shows per-action status and conflicts. Detailed tokens, component states and responsive rules are in [05 UI design](05_UI_Design_System.md).

**Offline team acceptance:** a caregiver who has a valid cached roster and offline access must see the same authorized roster after disconnect, with a freshness timestamp and no management actions. A successful reconnect replaces it; revoked access clears it. No cached roster → explicit unavailable state, never a misleading empty team.

**Offline medication acceptance:** after durable queue save, display TAKEN/SKIPPED — pending sync, show last confirmed status, suppress duplicate Taken/Skipped/claim/correction CTAs and provide a review link. A failed storage write must not show success. Reconnect confirms or rejects individually; conflict shows authoritative state and review reason. Discard only after explicit confirmation.

## 8. Acceptance and constraints
See QA plan and 78-finding remediation matrix. Must prove authorization through every access path, dose uniqueness, atomic transitions, replay recovery, no sensitive payload leakage, unknown SOS values and all failure cases. Proposed NFR targets: 99.9% monthly availability, API p95 <500ms for indexed metadata reads at 100 concurrent active users/tenant test cohort, reminder processing p95 <60s when dependencies healthy; alert on >5min lag. RPO 15 min / RTO 4h, validate in staging; no delivery guarantees during outages. Accessibility WCAG 2.2 AA target, keyboard navigation, visible focus, labels, status not color-only; emergency UI readable on mobile. Limits and targets pending owner approval.

### Core release acceptance criteria (retained and updated from original FSD)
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

## Identity/onboarding staging increment
Fictional @example.test accounts register, complete an operator-issued test challenge, sign in, enroll a TOTP authenticator, and create a synthetic care group with explicit test-only notice and recent MFA. Group creation writes creator-only membership and unknown medical fields. Real verified email/phone, invitation redemption, clinical consent, recovery and full profile editing remain required and not enabled. Normative production behavior above is unchanged.

### Group and team staging increment
Candidate implementation adds group profile/contact updates, bound single-use invitations, multi-use approval, role/relationship changes, admin promotion and leave/removal with last-admin and one-recipient guards. Staging permits fictional test identities and reserved phone numbers only; self-downgrade through PATCH is disallowed (another admin may downgrade; leave remains available). Admin promotion requires the target to have enrolled MFA. Full contact verification, consent review and owner approval of production policies remain required. Normative production requirements are unchanged.

### User-reported group UX corrections
Pending invitation secrets remain one-time; admin may rotate a lost code without changing expiry, usage or existing approval requests. Pending applicants' names and verified synthetic email are disclosed only to the approving group admin, not roster or applicant response. Sensitive actions prompt current-session MFA rather than require logout. Expired/revoked login is distinct from MFA freshness. Revoked active group recovers to an authorized remaining circle or empty onboarding. Floating success/error feedback and join navigation/checkbox corrected. Production tests pending.

### Owner-approved invitation recovery and onboarding update
Replaces earlier hash-only/one-time display product rule for new and rotated invites: retain an encrypted copy plus redemption hash; only original creator with active primary-admin membership and recent MFA may reveal or replace active code. Other admins can revoke. Legacy hash-only records cannot be reconstructed. No change to shared code on reveal. First-circle onboarding has no workspace nav; invitees without MFA may sign in with password while admin creation/promotion requires MFA. SOS editor preserves unknown vs none known vs listed allergies and conditions. Test contact confirmation is member attestation, not verified ownership.

### Core care workflow staging increment
Candidate implementation adds task create/edit/assign/respond/notes/complete/cancel/correct and scoped historical lists; checklist content is set on create, existing item toggle retained. Evidence links remain blocked until verified vault storage exists, explicit no-document reason permitted. Medication create/edit/stop with revisions, fixed/interval/PRN slots, claim/release, correction and date-filtered history; UI records existing fictional clinician instructions only. Timeline source-filtering, A/F audit and coordination notes. Local worker starts accepted tasks, extends 48h horizon and marks unconfirmed doses MISSED; no SLA/reminder push delivery. Timezone change for an existing regimen is rejected pending explicit reviewed migration. Production acceptance pending.

In-app inbox now displays authorized task/missed-dose events, with read state. SLA escalation, scheduled reminder delivery, push devices and real-time invalidations remain pending.

### Vault staging implementation increment
Candidate pipeline: bound upload, allowed MIME/size, checksum/signature and ClamAV checks, immutable exact S3 version and metadata commit. All active members upload; caregiver only with own current accepted task and private sharing. Current group/document authorization applies to list/download/sharing/archival; archive hides bytes/source links, restore before 30d if version exists. Task prerequisite and current-assignment outcome evidence, prescription links and document timeline connected. Download-only until safe isolated preview/hardened parsing. Retention worker opt-in for synthetic bucket; production policy and integration tests open.

## Handover alert increment (synthetic staging)

The reconciliation worker now creates in-app SLA, 24-hour and two-hour handover reminders, and overdue alerts. SLA goes to current admins and the eligible creator; reminders go to the accepted assignee; overdue goes to admins, eligible creator and current assignee. Receipts, notifications, audit and outbox intent are committed under the same group transaction fence. The SLA and reminder keys include assignment and schedule revisions; overdue uses schedule revision only. Obsolete or terminal alerts are omitted from the inbox. New acceptance/rescheduling records the reminder eligibility time; legacy accepted records without this field do not backfill reminders. After downtime only the most recent eligible pre-task reminder is issued. No external push, real-time delivery or guaranteed notification timing. The worker must be running. No new environment settings or destructive migration. Live Atlas transaction and worker integration acceptance remain pending.

## Medication reminders and synthetic password recovery

The local worker creates a generic inbox reminder for active scheduled doses from the scheduled instant until the 45-minute unconfirmed deadline. It checks the current regimen revision and group membership, records the reminder in the same transaction as the inbox/audit/outbox intent, and never marks the dose taken. SENT means inbox creation only in staging, not external delivery. Obsolete reminders are hidden at read time. Missed alerts retain their separate deadline and manager-only audience. The reminder audience is all current care-circle roles; no push or clinical instruction is sent.

Forgot test password uses the existing password-reset API contract. Request is generic and rate-limited; no email is sent. The local operator may issue a short-lived code for a verified synthetic account with `node --env-file=.env server/issue-verification.mjs qa@example.test --reset`. Confirm consumes the purpose-bound code once, changes the password, revokes sessions and refresh tokens and retains confirmed MFA. Never share codes or real credentials. Real contact proof, MFA recovery, live transaction tests and production acceptance remain pending.

## Pilot email verification increment (candidate)

Registration and password reset can deliver their six-digit codes by email when
`EMAIL_PROVIDER` is set. Real addresses register only if `CARE_CIRCLE_PILOT_EMAILS` invites
them; `@example.test` remains available. Responses stay generic and delivery happens after the
response. A persistent daily budget protects the provider's free quota. Without a provider, the
operator CLI is unchanged. Real delivery acceptance, contact-change re-verification, MFA
recovery and SMS remain pending. Normative requirements are unchanged.

Pilot change (16 December 2026): caregivers have no relationship label, because they are hired
or professional helpers rather than relatives; other roles keep a required relationship to the
recipient. Verification and reset screens offer Resend code after a 60-second wait.

## Privacy request fulfilment (pilot, 19 December 2026)

A signed-in user may request access to or an export of their data, a correction, deletion of
their account, or withdrawal of consent for one circle or for the whole account. An operator
reviews each request (statuses PENDING → IN_REVIEW → RESOLVED or REJECTED; review may be
skipped; terminal states are final) and may record a note the requester sees. Resolution by
type: access and export produce a JSON download in the Privacy panel for 72 hours; correction
changes the display name when the reviewer supplies one; deletion disables the account, signs it
out everywhere, removes its authenticator and ends its circle memberships, releasing open
handovers assigned to it and notifying the circle's admins; the account is soft-deleted like every
other deleted record, so it is gone for every purpose, including the uniqueness of its e-mail
address, which may register again, while the stored records remain for a retention decision (owner
rule, 19 December 2026: soft delete is the only delete and must behave as a real delete); withdrawal for a circle freezes that circle for every member
(`CONSENT_REQUIRED`) without deleting it; withdrawal for the account is a deletion. An account
that is the only admin of a circle with other members cannot be deleted until another admin
exists. Production acceptance needs real erasure and a retention policy from the legal and
privacy review.

## Account security (pilot, 19 December 2026)

In Account security a signed-in user can change their display name (shown to their circles at
once), change their password (current password required; with an authenticator, a fresh
authenticator confirmation; every other device is signed out), set up or replace their
authenticator, and generate ten single-use recovery codes, shown once, that sign them in when the
authenticator is unavailable. The screen shows how many codes remain and warns at three or fewer.
Sign-in and the in-app "Confirm your identity" prompt both offer a recovery code in place of the
authenticator code; each use spends one code. After a recovery-code sign-in, Account security
opens with "Replace your authenticator" already started. "Delete account" asks the
user to type DELETE and files a privacy deletion request; it is fulfilled by the reviewer as in
Privacy request fulfilment, and the open request is shown instead of the form until then.
