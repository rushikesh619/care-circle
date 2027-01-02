# CareCircle v2.2 — REST API & real-time events contract

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. The historical consolidation used REST and event version 2.0.0. The later group UX increment revises the REST specification to 2.1.0 (see below); event contract and API base path remain unchanged.

Normative wire schemas: [OpenAPI](../contracts/openapi.json) and [AsyncAPI](../contracts/asyncapi.json). `/api/v2` breaking version; original v1 not deployed assumed. JSON UTF-8, id=24 hex ObjectId, timestamp RFC3339 UTC, date-only YYYY-MM-DD. Unknown request fields rejected. Server ignores client actor/role/group claims; resource group resolved server-side. All protected routes use bearer JWT (15 min) plus current session; all mutations except public identity/auth require UUID Idempotency-Key (auth has separate rotation rules); existing resource updates require `If-Match: "<version>"`; assignment actions additionally require assignmentVersion in body. Returns current authorized DTO with version, or 204 for commands with no resource response; 201 creates; 202 async upload/approval/exports; JSON page `{items,nextCursor}`. Cursor signed, bound to group/user/filter and timestamp+id; limit 1–100 default 20. No raw password hashes, token hashes, storage keys or audit data in standard DTOs. Error `{error:{code,message,details,requestId}}`; details only authorized current version/state, never secrets. `X-Request-Id` echoed. Cache-Control no-store for health/auth responses. Request timeouts and retry in 04.

## Endpoint inventory and guards
OpenAPI lists methods, paths, DTOs and status families. FSD §2 controls resource ownership beyond roles; groups route uses current membership, account endpoints current session. Public auth only register, verify, login, refresh, password reset request/confirm; MFA proof supplied at login or challenge. Invite redemption uses token in body rather than URL (v1 migration). Access errors 401/403; unknown IDs 404 (nonmember existence not disclosed; known revoked group replay 403); 409 state/version/idempotency conflicts; 410 expired invite tombstone; 422 business validation; 429 throttling; 503 transient dependency unavailable.

| Domain | Endpoints relative to /api/v2 | Guard / result |
|---|---|---|
| Identity | POST auth/register, verify, login, refresh, logout, logout-all, password-reset/request, password-reset/confirm; POST auth/mfa/enroll, auth/mfa/confirm | verified login, session rotation, privileged MFA; no identity enumeration |
| Groups | GET/POST groups; GET/PATCH groups/{groupId}; GET/PUT groups/{groupId}/emergency-contacts; GET groups/{groupId}/members | list only own; create policy; A/F edits; contact replacement versioned |
| Membership | GET/POST groups/{groupId}/invites; DELETE groups/{groupId}/invites/{inviteId}; POST invites/accept; GET groups/{groupId}/redemptions; POST groups/{groupId}/redemptions/{redemptionId}/decision; PATCH/DELETE groups/{groupId}/members/{userId}; POST groups/{groupId}/leave; POST groups/{groupId}/transfer-admin | A manage, leave self, atomic last-admin and use count; token once, listing never secret |
| Tasks | GET/POST groups/{groupId}/tasks; GET/PATCH tasks/{taskId}; PATCH tasks/{taskId}/assign; POST tasks/{taskId}/respond, complete, cancel, correct; PATCH tasks/{taskId}/checklist/{itemId}; GET/POST tasks/{taskId}/notes | FSD §2, version + assignment guard; conditional completion, valid links |
| Medication | GET/POST groups/{groupId}/medications; GET/PATCH medications/{medId}; PATCH medications/{medId}/stop; POST medications/{medId}/prn-logs; GET groups/{groupId}/medication-logs; GET groups/{groupId}/dose-summary; GET groups/{groupId}/planned-doses; POST medication-logs/{logId}/claim, release, ack, correct | schedule revision, slot CAS, PRN warning acknowledgement, late/skip reasons |
| Vault | POST groups/{groupId}/documents/presign-upload; GET upload-sessions/{uploadId}; POST upload-sessions/{uploadId}/validate; POST groups/{groupId}/documents; GET groups/{groupId}/documents; GET documents/{docId}; GET documents/{docId}/content; PATCH documents/{docId}/sharing; DELETE documents/{docId}; POST documents/{docId}/restore | uploader session + validated object; metadata commit; gateway streams authorized bytes; no v2 direct presigned GET |
| History/SOS | GET groups/{groupId}/timeline, audit-logs; POST groups/{groupId}/emergency-notes | source-filtered timeline; audit A/F; manual note by A/F |
| Notifications | GET notifications; GET notifications/unread-count; POST notifications/{notificationId}/read; POST notifications/read-all; POST devices; DELETE devices/{deviceId} | current user only; current source authorization; revoke device on logout |
| Sync/privacy | GET groups/{groupId}/snapshot; POST privacy-requests; GET privacy-requests; GET privacy-requests/{requestId}; GET privacy-requests/{requestId}/export | snapshot scoped, current membership; own privacy requests; review and resolution by the operator CLI outside the user API; export download only by the requester while the window is open |

## Real-time protocol

**v1 scope amendment (owner decisions, 16 and 19 December 2026).** Socket.IO is not part of v1
and no socket server is deployed. Clients learn of changes by polling:
`GET /groups/{groupId}/sync-status` returns `{revision, membershipVersion}` for the caller in
that circle (membership, consent and session are checked as for any read). The client polls
every 5 seconds while online and signed in, and reloads the snapshot when either value changes;
it also reloads on reconnect and after its own writes. The revision is raised by the outbox
publisher after it has rechecked that the user may still read the source, so it carries no
content and reveals nothing about records the user cannot read. Losing access shows up as a 403
on the next poll; the client then re-requests the snapshot, is refused, and clears that circle's
cached data.

**What a snapshot reaches in time** (`app/server/snapshot-window.mts`; no schema change). On the
care circle's clock, at the moment it is read: the doses of today, and the open handovers
planned for today and the six days after it (seven calendar days), together with every earlier one that is
still open (so an overdue handover is never dropped). Completed and cancelled handovers are not
part of it. The window is worked out on every read, so it moves on at the circle's midnight
without a job; the client reads a snapshot at least every 30 seconds while online. Until 27
December 2026 the handovers reached to the end of the calendar week, which on a Sunday meant
today only.

The two paragraphs below describe the socket protocol and are retained as the design for a later
release. Their rules that do not depend on a socket apply to polling unchanged: events are
invalidations and never state patches, there is no replay, the authorized snapshot is the
recovery path, stale responses are discarded by request generation, and revocation clears the
cache and rejects queued writes. `contracts/asyncapi.json` likewise describes the later-release
event envelope; in v1 its event types exist only as outbox and inbox notification types.

Socket.IO handshake auth token, verify issuer/audience/session/MFA, join only server-managed `user:{userId}` and internal per-session room. No client join/group-room subscriptions. Every emission resolves current authorized audience and current session; no clinical free text, titles, names, dose status or file URLs in socket event. Generic `state:invalidated` contains eventId UUID, schemaVersion=2, eventType (domain enum), groupId, aggregateType/id/version, occurredAt, actorType, optional actorId (omit if unnecessary), correlationId. Resource-specific event only if recipient can currently read source; access lost receives coarse GROUP_SCOPE_CHANGED (group id, group version; no revoked resource details), group removal receives `access:revoked` minimal group ID via current user's room, including formerly authorized user, not group payload. No arbitrary client→server events except authenticated heartbeat/reauth transport; client mutations REST only. Expired token disconnect at TTL; reconnect with refresh, no stale-room rejoin. Session-specific disconnect on logout; logout-all all sessions. Socket rate limits and origin allowlist.

Every mutation creates outbox event in same transaction. Publish at least once, duplicate possible, not durable socket delivery. Publisher may retry after emit crash. Client dedupes eventId (bounded LRU), records aggregateVersion for invalidations, never applies state patches from events. All invalidations coalesce a new authorized fetch. On version gap, reconnect, app focus, network return, or every 30s while active, fetch snapshot. No event replay guarantee; full authorized snapshot fallback is normative. Snapshot read uses Mongo snapshot read transaction: group/member versions, members (authorized minimal roster, max 100), SOS, open tasks this week (and overdue), active meds, today logs, serverTime, snapshotId; bounded data, if over limits return paginated resource reads with version fence/retry. Snapshot includes no private document content; vault/timeline/audit separately refreshed with authorized query. Client subscribes before snapshot, buffers invalidations during fetch, discards stale responses via request generation, reruns if buffered invalidation or group version changed; repeat until stable with debounce/backoff. Cache replacement atomic, remove missing resources. Refresh access on group switch. Reconnect reauth -> snapshot -> replay per aggregate -> fetch again; revoke clears group cache and rejects queued writes, notifies user without PHI. Missed alerts family/admin only, task alerts assigned/creator as specified; notification inbox authorized at fetch, generic push. Outbox records eventType; AsyncAPI describes invalidation and revocation envelope, not invented per-event clinical payloads.

### REST / event / offline integration rules
| Action | Request / query | Authoritative follow-up |
|---|---|---|
| Open selected patient | GET groups/{groupId}/snapshot | Authorized minimal roster and current state; retain snapshot freshness |
| Open Team online | GET groups/{groupId}/members | Authorized names/roles/relationships only; offline uses cached snapshot |
| Mark scheduled dose | POST medication-logs/{logId}/ack | Current canonical dose DTO; invalidate authorized viewers |
| Offline Taken/Skipped | Queue same ack operation, UUID key and expected version | Pending UI only until canonical response; no duplicate actions |
| Task note/checklist | POST tasks/{taskId}/notes or PATCH tasks/{taskId}/checklist/{itemId} | Task version and assignment precondition; authorized refetch |
| Group role/removal | PATCH/DELETE groups/{groupId}/members/{userId} | Membership version, scope invalidation or access revocation |
| Document sharing/archive | PATCH documents/{docId}/sharing or DELETE documents/{docId} | Refresh authorized vault, task links and timeline; no restricted clinical payload |

The client must not fabricate a server update (in v1, a sync revision; later, a socket event) on local queue save. On reconnect, reconcile authorization and snapshot before replay, then reconcile the final canonical state. A pending display is not a server status enum. For a 403 revoked-group response, drop protected cached data and redact failed mutation details. For 409/422, show safe authoritative information and explicit review. A duplicate queue action is prevented in UI and by client queue guards; the server independently enforces idempotency and state/version constraints.

## Domain event catalog
GROUP_CREATED, GROUP_PROFILE_UPDATED, GROUP_SCOPE_CHANGED, MEMBER_JOINED, MEMBER_REMOVED, MEMBER_ROLE_CHANGED, INVITE_UPDATED (A only), TASK_CREATED, TASK_UPDATED, TASK_ASSIGNED, TASK_ACCEPTED, TASK_DECLINED, TASK_STARTED, TASK_CHECKLIST_UPDATED, TASK_NOTE_ADDED, TASK_COMPLETED, TASK_CORRECTED, TASK_CANCELLED, TASK_OVERDUE, TASK_SLA_ESCALATED, MEDICATION_CREATED, MEDICATION_UPDATED, MEDICATION_STOPPED, DOSE_GENERATED, DOSE_REMINDER, DOSE_STATUS_CHANGED, DOSE_CLAIM_CHANGED, DOSE_MISSED_ALERT, DOSE_CORRECTED, DOCUMENT_UPLOADED, DOCUMENT_ARCHIVED, DOCUMENT_RESTORED, DOCUMENT_VISIBILITY_CHANGED, TIMELINE_ENTRY_CREATED, EMERGENCY_CONTACTS_UPDATED, EMERGENCY_NOTE_CREATED, NOTIFICATION_CHANGED. Document privacy change uses group scope invalidation for users losing access and ordinary resource invalidation for users retaining access. Timeline events inherit source authorization. System actor has no fabricated user ID. No client-side role filtering as security boundary.

## Error catalog
| HTTP | Codes and action |
|---|---|
| 400 | INVALID_REQUEST, INVALID_CURSOR, INVALID_ID: correct input |
| 401 | TOKEN_EXPIRED, INVALID_TOKEN, SESSION_REVOKED, SESSION_EXPIRED, MFA_REQUIRED: refresh once or sign in. `SESSION_EXPIRED` (the session ran out and was not withdrawn) lets the device keep its saved emergency details; every other session refusal erases them |
| 403 | NOT_GROUP_MEMBER, INSUFFICIENT_GROUP_ROLE, FORBIDDEN_RESOURCE_OWNER, CAREGIVER_DOC_RESTRICTED, CONSENT_REQUIRED: reject and purge unauthorized local data |
| 404 | RESOURCE_NOT_FOUND, INVITE_NOT_FOUND: no existence leak; also any unmatched `/api/v2` path |
| 409 | VERSION_CONFLICT, ASSIGNMENT_CHANGED, DOSE_ALREADY_RESOLVED, DOSE_CLAIMED, INVITE_USED, LAST_ADMIN_REQUIRED, DUPLICATE_MEMBER, CARE_RECIPIENT_EXISTS (the circle already has its care receiver: a member, a pending invitation, or a creator who is the receiver), IDEMPOTENCY_KEY_REUSED, UPLOAD_STATE_CONFLICT, PRN_WARNING_ACK_REQUIRED, INVALID_TRANSITION (privacy export requested before resolution or for a non-export request): show authorized current state, reconcile |
| 410 | INVITE_EXPIRED, DOCUMENT_PURGED, EXPORT_EXPIRED (privacy export window of 72 hours closed; file a new request): cannot retry |
| 413/415 | FILE_TOO_LARGE, UNSUPPORTED_MEDIA: choose valid file |
| 422 | COMPLETION_DOC_REQUIRED, INVALID_DOCUMENT_LINK, SKIP_REASON_REQUIRED, DECLINE_REASON_REQUIRED, LATE_REASON_REQUIRED, INVALID_SCHEDULE, INVALID_TRANSITION, CHECKLIST_CONFIRMATION_REQUIRED, VALIDATION_FAILED: explicit correction |
| 429 | RATE_LIMITED: Retry-After |
| 501 | NOT_IMPLEMENTED: contract operation deliberately absent from this build (device registration in the pilot); do not retry |
| 503 | DEPENDENCY_UNAVAILABLE, TRANSACTION_RETRY_EXHAUSTED: retry same key with jitter |

## Implementation increment (unverified)
Staging route coverage: GET groups, group, members, snapshot and task; POST dose ack; PATCH checklist. Request and projected response validation reference the existing OpenAPI schemas. Pagination is incomplete; outbox records are not published, and no real-time transport or identity endpoints are enabled. All remaining routes fail closed; this is not a new wire version or a conformant complete API.

### Identity route increment
Implemented staging POST auth/register, verify, login, refresh, logout, logout-all, mfa/enroll, mfa/confirm and groups using existing wire schemas. Auth endpoints intentionally restrict registration to @example.test and group creation to synthetic-only consent. Verification delivery is an operator CLI, not an external contact provider. Password reset and remaining membership routes fail closed. No wire version change; complete conformance and integration verification remain pending.

### Group management route increment
Candidate staging routes: PATCH groups/{groupId}, GET/PUT emergency-contacts, GET/POST invites, DELETE invite, POST invites/accept, GET redemptions, POST decision, PATCH/DELETE member, POST leave and transfer-admin. Existing machine schemas are reused; invite/redemption pages use signed _id keyset cursors bound to account/group/collection (not the full timestamp cursor design). New staging-specific errors include SYNTHETIC_PHONE_REQUIRED, GROUP_CAPACITY_REACHED and INVITE_SECRET_NOT_REPLAYABLE; formal error catalog reconciliation remains a release gate. An invite creation replay cannot return a secret; revoke lost token before creating a new invite. No wire version change. General group/member pagination and actual Socket.IO delivery remain open.

### REST specification revision 2.1.0
Added POST /auth/mfa/step-up (code, 204), POST /groups/{groupId}/invites/{inviteId}/rotate (Idempotency-Key and If-Match, 200 InviteCreated, no body), and AdminRedemptionPage for admin list, with nullable name/email for nonpending/unavailable records. Applicant redemption response is unchanged. Rotation replay returns INVITE_SECRET_NOT_REPLAYABLE; old hash invalid immediately. Existing /api/v2 base and AsyncAPI version are unchanged. Added errors MFA_NOT_ENROLLED and MFA_CODE_INVALID_OR_REUSED. Runtime contract validation pending.

### REST specification revision 2.2.0
POST /groups/{groupId}/invites/{inviteId}/reveal (creator/admin + fresh MFA; 200 InviteCreated; no mutation of code), Invite canRevealCode/canRotateCode flags, creator-only rotation; POST /groups/{groupId}/emergency-contacts/{contactId}/confirm (A/F; version and idempotency; 200 Group). User mfaEnabled flag; no password bypass. Legacy invite reveal returns INVITE_CODE_UNAVAILABLE. /api/v2 and AsyncAPI unchanged.

POST /groups/{groupId}/invites/{inviteId}/remember accepts the known existing token with version/idempotency, creator/admin recent MFA and hash comparison; adds encrypted copy without changing token hash, expiry, usage or approvals. Incorrect token -> INVITE_CODE_MISMATCH. Legacy recovery is not hash reversal.

### Core care route implementation
Mounted existing task list/create/edit/assign/respond/notes/complete/cancel/correct, regimen list/create/get/edit/stop/PRN, dose list/claim/release/correct, timeline, audit and emergency notes routes. Existing OpenAPI 2.2.0 schemas used; no new paths or wire version. Vault-linked task/regimen evidence returns VAULT_NOT_ENABLED. Existing-regimen timezone changes return TIMEZONE_CHANGE_REQUIRES_REVIEW until reviewed change flow. Local worker is not Socket.IO transport. Task assignment history written but no dedicated read UI/API in this increment. Contract tests pending.

Mounted existing GET /notifications and POST /notifications/{notificationId}/read. No new wire schema. Current notification sources are TASK_* and DOSE_MISSED_ALERT only; other types fail closed. Event names for new core workflow mutations aligned to AsyncAPI; delivery pending.

### REST specification 2.3.0 — timeline enrichment
Existing GET /groups/{groupId}/timeline adds optional actorName, sourceTitle, detailBasis (EVENT/PARTIAL), and allowlisted label/value/kind details. Audit adds optional actorName. No new URL, event schema or required response fields. Exact stored revision used for new task/regimen events; old events use latest historical revision at/before event timestamp where unambiguous. No current-regimen substitution. Membership role/relation at event available for new snapshots. Document metadata remains fail-closed. Actor/member display names are current display labels from group-linked synthetic accounts, not historical name snapshots.

### REST specification 2.4.0 — vault
Mounted existing presign-upload, own status, validate, commit, authorized document list/get/content, sharing/archive/restore. Added GET /groups/{groupId}/vault-status (configuration flag only) and optional Snapshot.documentCount. Upload contains short-lived S3 signed fields; content gateway returns attachment bytes, no stored public URL. Task prerequisite/outcome and Medication.linkedPrescriptionDocId validated and permission-filtered. Document timeline source-authorized. Existing /api/v2 and AsyncAPI version unchanged. Endpoint/schema integration testing pending.

Handover alert increment: TASK_REMINDER_24H and TASK_REMINDER_2H join the AsyncAPI event catalog; TASK_SLA_ESCALATED and TASK_OVERDUE retain their existing names. The Notification DTO is unchanged (type is a string). Delivery remains inbox-only; transactional outbox intents are not socket delivery. Current source, assignment and schedule authorization is rechecked before listing or marking as read.

## Medication reminders and synthetic password recovery

The local worker creates a generic inbox reminder for active scheduled doses from the scheduled instant until the 45-minute unconfirmed deadline. It checks the current regimen revision and group membership, records the reminder in the same transaction as the inbox/audit/outbox intent, and never marks the dose taken. SENT means inbox creation only in staging, not external delivery. Obsolete reminders are hidden at read time. Missed alerts retain their separate deadline and manager-only audience. The reminder audience is all current care-circle roles; no push or clinical instruction is sent.

Forgot test password uses the existing password-reset API contract. Request is generic and rate-limited; no email is sent. The local operator may issue a short-lived code for a verified synthetic account with `node --env-file=.env server/issue-verification.mjs qa@example.test --reset`. Confirm consumes the purpose-bound code once, changes the password, revokes sessions and refresh tokens and retains confirmed MFA. Never share codes or real credentials. Real contact proof, MFA recovery, live transaction tests and production acceptance remain pending.

Privacy request intake is available from Account security and first-circle onboarding. The existing three privacy endpoints validate the contract, require current sessions, bind reads to the requesting account, support signed cursor pagination and deduplicate creation by request key. Requests optionally reference a currently authorized circle. Intake is not fulfillment: all new requests are PENDING, and no user API automatically erases/exports data, approves withdrawal or changes access. Since 19 December 2026 an operator resolves requests on the command line (document 04, "Privacy request fulfilment"); the user API shows the outcome and serves the export download (REST 2.12.0 below).

## MongoDB outbox refresh publisher (synthetic staging)

The existing reconciliation worker now processes bounded pending outbox batches every two seconds in watch mode. For supported source types, it resolves current group/consent and membership under the group fence, checks current source visibility, atomically materializes an opaque per-user/group refresh revision, and marks the event PUBLISHED. There is no external side effect in the transaction. Retry failures are backed off and eventually marked FAILED; unsupported or unavailable sources record a no-delivery outcome. A new authenticated GET /groups/{groupId}/sync-status endpoint returns only the requesting member's revision and membershipVersion, not event content. The client polls every five seconds while online and idle and refetches the authorized group list/snapshot on a changed revision. The existing 30-second/focus/reconnect fallback remains, including for former source viewers, unsupported notification events and missed signals. This is a staging polling transport, not Socket.IO, event replay, push delivery or Redis/BullMQ. Live competing-worker, revocation, backlog and retry tests remain outstanding. No additional environment variables or dependencies.

## Pilot email verification increment (candidate)

Registration and password reset can deliver their six-digit codes by email when
`EMAIL_PROVIDER` is set. Real addresses register only if `CARE_CIRCLE_PILOT_EMAILS` invites
them; `@example.test` remains available. Responses stay generic and delivery happens after the
response. A persistent daily budget protects the provider's free quota. Without a provider, the
operator CLI is unchanged. Real delivery acceptance, contact-change re-verification, MFA
recovery and SMS remain pending. Normative requirements are unchanged.

REST 2.5.0: `POST /auth/verify` requires `password` in addition to `identifier` and `code`.
Registering again with an unverified address replaces its pending name and password; verified
accounts are unchanged. This prevents pre-claiming an address without mailbox access.

REST 2.6.0: public `POST /auth/verify/resend` (`identifier` only, generic 202) sends a new
verification code at most once per 60 seconds per account when email delivery is configured.
`relationLabel` is optional in Member, Invite and the invite request: it is omitted for
caregivers and required for every other role.

REST 2.7.0: `GET /groups/{groupId}/vault-status` adds optional `virusScanning` (false when the
synthetic pilot vault runs without antivirus).

REST 2.8.0: `PATCH /tasks/{taskId}/checklist` saves several checklist item states in one revision
(`assignmentVersion`, `items` of `{id, isDone}`, `clientOccurredAt`; Idempotency-Key and If-Match
required). 409 `NO_CHANGES` when no item differs. The single-item route is unchanged.

REST 2.9.0: `GET /groups/{groupId}/tasks` accepts `sort` (`newest`, `scheduled-desc` default,
`scheduled-asc`) and `type` (`APPOINTMENT`, `ERRAND`, `LAB_TEST`).

REST 2.10.0: every other paginated list accepts `sort` (`newest` default, `oldest`): medications,
medication-logs, documents, timeline, audit-logs, task notes, invites, redemptions, notifications
and privacy-requests. New filters: medications `q` (case-insensitive name search, metacharacters
literal, 100 characters); audit-logs `entityType` and the documented `from`/`to` (previously
ignored); invites `status` (read-model status, so `PENDING` excludes and `EXPIRED` includes
stored-pending invites past expiry); redemptions `status`; notifications `state`; privacy-requests
`status` and `type`. Unknown values return 400 `INVALID_REQUEST`. Each cursor is signed with the
request's sort and filters and returns 400 `INVALID_CURSOR` if reused with different ones. Response
schemas are unchanged. Members and the circle list are bounded and unpaginated; the UI filters and
sorts them in the browser.

Join requests in notifications (27 December 2026; no schema or version change). In the inbox list `Notification.actorName` of a
`JOIN_REQUEST` is now the display name of the person asking to join (before: never set). Only the
circle's administrators see it, only while the request is pending, and only for a verified account
that is not disabled, as in `GET /groups/{groupId}/redemptions`. The email is unchanged and names
nobody.

REST 2.26.0 (31 December 2026), profile pictures. `PUT /account/picture` takes `{image}`: a
square JPEG of 64 to 512 pixels a side as canonical base64 text (at most 100,000 characters; this
one request accepts a body of 128 kB, every other 32 kB). The server removes the picture's
metadata (every application segment except JFIF, and comments) and keeps at most 60,000 bytes:
413 `FILE_TOO_LARGE` beyond that, 422 `VALIDATION_FAILED` for anything that is not such a JPEG,
400 `INVALID_REQUEST` for a body of another shape. It returns the `User` with a new
`pictureVersion` (versions never repeat for an account). `DELETE /account/picture` removes the
picture and its bytes and returns the `User` without `pictureVersion`; repeating it changes
nothing. Neither takes an Idempotency-Key or If-Match. `GET /users/{userId}/picture` returns
`{userId, version, image}` (base64 JPEG) to the person, to an active member of a care circle the
person is an active member of, and to the primary admin of a circle where the person's join
request is `PENDING_APPROVAL`; otherwise, and when the person has no picture, 404
`RESOURCE_NOT_FOUND`. `User`, `Member` (snapshot and member list) and `AdminRedemption` (a
waiting request only) gain the optional `pictureVersion`.

REST 2.27.0 (2 January 2027), place search for the place picker. Three requests for the active
members of the care circle in the path; none stores anything, none takes an Idempotency-Key or
If-Match. `GET /groups/{groupId}/place-search/status` returns `{enabled}`: whether this
deployment has a server key for Google's Places API (New). `POST
/groups/{groupId}/place-search/suggestions` takes `{query, sessionToken}` (3 to 120 characters;
a UUID the screen makes up for one search) and returns `{suggestions}`: at most five of
`{placeId, name, detail?}`, places in and around India first. `POST
/groups/{groupId}/place-search/details` takes `{placeId, sessionToken}` and returns `{placeId,
address?, latitude, longitude}`; the name is the one the suggestion carried, and `placeId` may be
a newer id for the same place. Both searches are POSTs so that typed text and the chosen place
travel in the body, never in an address. Membership is checked before the body: 401 and 403 come
before 400. Then 400 `INVALID_REQUEST` for a body of another shape, 503
`PLACE_SEARCH_UNAVAILABLE` when search is off or Google cannot be reached or refuses, 429
`RATE_LIMITED` over the per-person limit (40 searches a minute and 500 a day, both requests
counted together), 422 `VALIDATION_FAILED` for text under 3 characters once trimmed, 404
`RESOURCE_NOT_FOUND` for a place Google does not know or has no position for.

REST 2.28.0 (2 January 2027), places with a pin. No new request. `Location` (a handover's
place) gains `placeId` (a Google place id) and `pin`: `{latitude, longitude, source, setAt}`,
where `source` is `PERSON` (the person put the pin there; kept for good) or `GOOGLE` (the
position is Google's; kept and served for 30 days from `setAt`). `Group` and the body of `PATCH
/groups/{groupId}` gain `preferredHospitalPlace`: `{address?, placeId?, pin?}` or null. Rules: a
`GOOGLE` pin needs a `placeId`, else 422 `VALIDATION_FAILED`; positions are stored to six
decimal places; `setAt` is the server's, a value in a request is ignored, and the same pin sent
back unchanged keeps its `setAt`; a `GOOGLE` pin past its 30 days is left out of every answer
while its `placeId` stays. A location sent without `placeId` or `pin` has none afterwards.
`preferredHospitalPlace` needs a `preferredHospital` name (422 without one), and clearing the
name clears the place. Records written before 2.28.0 are served unchanged.

REST 2.29.0 (2 January 2027), saved places: the places a care circle goes to again, kept once
and picked from a list. A saved place is `{id, groupId, version, name, address?, placeId?,
pin?}`, with `pin` under the rules of 2.28.0. `GET /groups/{groupId}/saved-places` (every active
member) returns `{items, truncated}`: at most 200 places by name, removed ones left out. `POST
/groups/{groupId}/saved-places` (primary admin, family member; Idempotency-Key) takes `{name,
address?, placeId?, pin?}` and returns 201 with the place. `PATCH /saved-places/{savedPlaceId}`
(same roles; Idempotency-Key and If-Match) takes the same body and replaces the place: a part
that is left out is removed, and the same pin sent back keeps its `setAt`. `POST
/saved-places/{savedPlaceId}/remove` (same roles; Idempotency-Key and If-Match, no body) takes
the place off the list and returns it with `removedAt`; a removed place answers 404 to a change.
A handover never refers to a saved place: the picker copies the place into the handover, so a
change to the list changes nothing already planned. Each change writes one audit entry about the
care circle (`SAVED_PLACE_CREATED`, `SAVED_PLACE_UPDATED`, `SAVED_PLACE_REMOVED`, with the saved
place's id and no name) and signals the circle's devices.

REST 2.30.0 (2 January 2027), the picker's map. `GET /groups/{groupId}/place-search/status`
also returns `map`: whether this deployment has a browser key, so the picker can show its map.
The map is not part of the API: it is the page `/place-frame`, which the app shows in a
sandboxed frame and talks to by `postMessage` (`docs/04`, "Place search and the map frame").

REST 2.31.0 (2 January 2027), the picker on the handover form. `POST
/groups/{groupId}/place-search/link` takes `{url}` (a pasted maps link, `http` or `https`, up
to 2000 characters) and returns what the link names: `{position: {latitude, longitude},
name?}` when it carries a position, or `{query}` when it only names a place to search for. It
needs no Google key, is open to every active member within the same per-person limits as the
searches, stores and logs nothing, and answers `422 VALIDATION_FAILED` for a link that is no
maps link or names no place, and `503 PLACE_SEARCH_UNAVAILABLE` when a short link's host
cannot be reached. Every `Group` answer now carries `places: {search, map}`: what the place
picker can use on this deployment (the same two facts as the status request), so a screen
asks nothing extra before showing the picker.

REST 2.25.1 (31 December 2026), unread count. `GET /notifications/unread-count` counts inbox
entries, not stored notifications: unread notifications about the same handover are one entry in
the inbox and count once; every other unread notification counts on its own. The response shape
and the limit of the 50 newest unread notifications are unchanged. Marking one handover's updates
read (`POST /notifications/read-all?sourceId=`) therefore lowers the count by one, whatever
`updated` says.

REST 2.25.0 (27 December 2026), planned doses. New `GET /groups/{groupId}/planned-doses?date=`
(optional `medicationId`), for every active member: the doses of one day on the circle's clock that
are not created yet, worked out from the active medicines. They have no id and no status and cannot
be recorded; `nextCursor` is always null. Doses are now created 168 hours ahead (before: 48).
`PATCH /medications/{medId}` no longer cancels and recreates the future doses: it updates the ones
still `SCHEDULED`, and only where the edit concerns them (01 §5). Saving without a change raises
`version` but not `scheduleVersion`.

REST 2.23.1 (27 December 2026), invitation limits removed. Owner decision: the app sets no
limit yet on how many people a circle invites. `POST /groups/{groupId}/invites` no longer answers
`422 GROUP_CAPACITY_REACHED` for pending invitations or `429 RATE_LIMITED` for invited addresses
a day; both checks of 2.23.0 are gone. `emails` and `InviteCreated.invites` take up to 50 entries
(before: 10); 50 is the size of one request, and more people take more requests. Nothing else
changes.

REST 2.24.0 (27 December 2026), seven days of doses for the Week view on Medications (UI/UX step
26; owner decision: one summary request on the server). New `GET /groups/{groupId}/dose-summary`
with an optional `end` (YYYY-MM-DD on the care circle's clock, year 1900–2100; default today;
anything else 400 `INVALID_REQUEST`). It answers `DoseSummary` for the seven calendar days ending
on `end`: `days` (seven entries, oldest first: taken, skipped, missed, notYet, cancelled and
asNeeded counts for the circle) and `medications` (name order; at most 200): each with
`medicationId`, `name`, `dosage`, `instructions`, `isActive` and seven `days`, each with the
scheduled doses as `marks` in time order (`TAKEN`, `SKIPPED`, `MISSED`, `SCHEDULED` for not yet
marked; at most 48 a day), the `cancelled` count and the `asNeeded` count (as-needed doses taken).
A medicine is listed when it was current at some point in the window (started before its end, not
stopped or ended before its start) or has a dose in it; one whose record is gone is named from its
doses. At most 5,000 dose records are read; `truncated` is true when there were more, or more than
200 medicines or 48 marks. Visibility is the dose list's: every active member, 403 for anyone else.
Read-only: nothing is recorded or audited. No other operation changes.

REST 2.23.0 (26 December 2026), invitation rules. No new operation.
`POST /groups/{groupId}/invites`: `intendedIdentifier` is no longer required when `maxUses` is 1.
New optional `emails` (1 to 10 addresses; 50 since 2.23.1, not together with `intendedIdentifier`): each address
gets an invitation of its own, bound to it, with `maxUses` 1; the request creates all of them or
none. An invitation with an address joins on `POST /invites/accept` at once (`APPROVED`); one
without always becomes a join request (`PENDING_APPROVAL`), whatever its `maxUses`. Before, the
number of uses decided this. `422 VALIDATION_FAILED` for an address with `maxUses` above 1, the
same address twice, both address fields, or a `CARE_RECIPIENT` invitation with several uses or
addresses (2.23.0 also refused a 21st pending invitation and a 41st invited address a day;
both limits were removed in 2.23.1);
`409 CARE_RECIPIENT_EXISTS` from this operation, from `PATCH /groups/{groupId}/members/{userId}`
and from an approval when the circle already has its care receiver.
`InviteCreated` keeps `invite` and `token` (the first invitation) and adds `invites`: one
`InviteIssued` per invitation (`invite`, `token`, and `delivery` for an invitation by email:
`SENT`, `EMAIL_UNAVAILABLE`, `ADDRESS_NOT_EMAILED`, `DAILY_LIMIT` or `SEND_FAILED`). The emails
are sent after the invitations are stored, so a failed email never loses an invitation; the
code can still be copied and passed on. `Invite` adds `email` (the invited address, for the
circle's administrators) and `needsApproval`. Replaying a create request still answers
`409 INVITE_SECRET_NOT_REPLAYABLE` and sends nothing.

REST 2.22.0 (26 December 2026), logging. New `POST /client-logs`: the screen reports a problem
of its own (an uncaught error, an unhandled promise, a failed render) for the server's log. No
token; same origin only (403 `INVALID_ORIGIN`); 20 a minute per address (429 `RATE_LIMITED`);
204 on success; nothing is stored. Body: `level` (`warn` or `error`), `kind` (`error`,
`unhandledrejection`, `render`), `errorName` (a plain word), and optionally `frames` (up to eight
`at …` stack lines), `view`, `appVersion` and `requestId` (the id of a failed request). There is
no field for an error message. Every response already carried `X-Request-Id` and every error
body `requestId`; the screen now shows its first eight characters as a reference after a server
failure. No other request or response changes.

REST 2.21.0 (26 December 2026), session endings. A session that reached the end of its 30 days
and was never withdrawn now answers 401 `SESSION_EXPIRED`, from `POST /auth/refresh` and from any
authenticated request; before, it answered `SESSION_REVOKED` like a withdrawn one.
`SESSION_REVOKED` keeps its meaning for everything else: a session, renewal token or account that
was withdrawn, and a renewal token the server does not know. `POST /auth/refresh` leaves the
refresh cookie in place on `SESSION_EXPIRED` and clears it on `SESSION_REVOKED`. The cookie now
lasts 365 days longer than the session, and the server keeps the hash of the session's newest
renewal token for the same time, so that a session which ran out can still be told from one
withdrawn later; the cookie renews nothing once the session has ended. No request or response
schema changes. A client that does not know the new code must treat it like `SESSION_REVOKED`.

REST 2.20.0 (notifications): `Notification` gains optional fields, returned by the inbox list
only and only for a record the caller may read: `sourceType` (`TASK`, `DOSE`, `JOIN_REQUEST`),
`sourceId` and `sourceTitle` (a handover's id and title; never set for doses or join requests),
`actorName` (the member who
made the change, while still a member of the circle; absent for system reminders and alerts),
`subjectId` and `subjectName` (for an assignment, the member who now holds the handover).
`GET /notifications/unread-count` returns `{count, capped}`: the unread notifications the caller
can still see among their 50 newest unread ones (since REST 2.25.1, with those about the same
handover counted once), with `capped` true when older unread ones were not counted. `POST /notifications/read-all` marks every unread notification of the caller read
(optionally only those about one record, `?sourceId=`), returns `{updated}`, takes no body and no
Idempotency-Key, and is idempotent. Notification types written by handover changes:
`TASK_CREATED`, `TASK_ASSIGNED`, `TASK_UNASSIGNED`, `TASK_ACCEPTED`, `TASK_DECLINED`,
`TASK_NOTE_ADDED`, `TASK_COMPLETED`, `TASK_CORRECTED`, `TASK_CANCELLED`, `TASK_RESCHEDULED`; a
join request waiting for approval writes `JOIN_REQUEST` to every admin and is shown only while it
is still pending. Recipients follow the role hierarchy in `server/notification-recipients.mts`;
the person who made the change is never among them. `NotificationPreferences` gains `allUpdates`
(the care recipient's choice; optional on `PUT`, where leaving it out keeps the stored value).

REST 2.11.0: `GET /account/notification-preferences` returns `{emailEnabled, emailScope,
emailDeliverable}` for the caller; `PUT` replaces `{emailEnabled, emailScope}` (`ALL` or
`HIGH_PRIORITY`), idempotent, no If-Match. Defaults: off, `ALL`. `emailDeliverable` is true only
when the deployment sends email and the verified address is invited and not `@example.test`.

REST 2.12.0 (19 December 2026): `PrivacyRequest` carries optional `resolvedAt`, `note`
(reviewer text shown to the requester) and `exportAvailableUntil`. New
`GET /privacy-requests/{requestId}/export` returns `PrivacyExport` for an own ACCESS or
EXPORT request that a reviewer resolved: `account` (id, name, timezone, e-mail, verification,
MFA flag, created), `circles` (every membership with role and dates), `records` keyed by
collection (memberships, consents recorded, privacy requests, sessions, notifications, tasks
created or assigned, task notes, assignment history, medications created, doses acted on, dose
history, documents uploaded, emergency notes, timeline and audit entries authored, invites
created, redemptions; at most 1000 newest each, `truncated` names the collections that hit the
limit) and e-mail preferences. Fields are the stored domain fields with ids and dates as
strings; keys matching hash, secret, encrypted, token or fence are dropped, and credential
collections are never read. Replies 409 `INVALID_TRANSITION` before resolution or for another
type, 410 `EXPORT_EXPIRED` after 72 hours, 404 for another account's request; each download is
audited (`PRIVACY_EXPORT_DOWNLOADED`). Operator resolutions write audit rows as actor SYSTEM:
`PRIVACY_REQUEST_IN_REVIEW`, `PRIVACY_REQUEST_RESOLVED`, `PRIVACY_REQUEST_REJECTED`,
`ACCOUNT_DELETED`, `ACCOUNT_RECTIFIED`, `CONSENT_WITHDRAWN`, and for each ended
membership the existing `MEMBER_REMOVED`, `GROUP_SCOPE_CHANGED` and `TASK_ASSIGNED`
events (audit and outbox), so other members' clients refresh. A deleted account's tokens
answer 401 `SESSION_REVOKED`; a circle whose consent was withdrawn answers 403
`CONSENT_REQUIRED` to every member.

REST 2.13.0 (19 December 2026), account security. `POST /auth/login` accepts `recoveryCode`
instead of `mfaCode` (12 base32 characters; case, spaces and dashes ignored; single use; wrong or
used codes answer 401 `MFA_REQUIRED` like a wrong authenticator code). `GET
/auth/mfa/recovery-codes` returns `MfaRecoveryStatus` `{remaining, createdAt}`. `POST
/auth/mfa/recovery-codes` returns `MfaRecoveryCodes` `{codes[10], createdAt}` once, with
`Cache-Control: no-store`, and invalidates earlier codes; 403 `MFA_NOT_ENROLLED` without an
authenticator, 403 `MFA_REQUIRED` without a confirmation in the last 10 minutes. `POST
/auth/password` takes `{currentPassword, newPassword}` and returns `Auth` for the same session
under a new epoch and refresh cookie; 422 `CURRENT_PASSWORD_INCORRECT`, 422 `VALIDATION_FAILED`
for an unchanged or invalid new password, 403 `MFA_REQUIRED` for accounts with an authenticator
and no recent confirmation; every other session and refresh token is revoked. `PATCH
/account/profile` takes `{name}` and returns `User`. `POST /auth/mfa/enroll` and `/confirm`
replace an enrolled authenticator when the session confirmed one in the last 10 minutes (403
`MFA_REQUIRED` otherwise). Account deletion has no endpoint of its own: the client files a
privacy request of type DELETE (REST 2.12.0).

REST 2.14.0 (19 December 2026). `POST /auth/mfa/step-up` takes exactly one of `code` (six
digits) or `recoveryCode` (same format and normalisation as at sign-in); both or neither answer
400 `INVALID_REQUEST`. A recovery code is used up and the session counts as confirmed for 10
minutes; a wrong or used code answers 422 `MFA_CODE_INVALID_OR_REUSED`, an account without an
authenticator 403 `MFA_NOT_ENROLLED`.

REST 2.15.0 (20 December 2026). `Snapshot.consent` is a new optional `ConsentSummary`
(`authorityType`, `recordedAt`, optional `noticeVersion`, nullable `recordedBy` user id) for the
circle's active consent record; it is omitted when the stored record has no usable type or time.
`POST /groups` keeps its schema; the pilot server now accepts optional recipient `dob`, `gender`,
`bloodGroup`, `allergies` and `chronicConditions` (omitted means unknown) and consent
`authorityType` `SELF` or `AUTHORIZED_REPRESENTATIVE`. `OTHER_REVIEWED` and `authorityRef` answer
422 `CONSENT_REQUIRED`; contacts, hospital and insurance at creation answer 422
`SYNTHETIC_DATA_ONLY`.
