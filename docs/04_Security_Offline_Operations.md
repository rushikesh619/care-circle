# CareCircle v2.2 — Security, privacy, offline sync & operations

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

## 1. Threat model and identity
Threats: cross-patient IDOR, malicious insider/caregiver, stolen device/token, invite guessing, stale session/caches, file spoofing/malware, races and notification leakage. Deny by default. Verify JWT signature/alg allowlist/issuer/audience/exp/nbf, sub and sid; token contains no group roles/email/PHI. Authoritative Mongo session active and account epoch checked for every protected request and socket delivery; revocation immediately prevents new authorization decisions; in-flight bytes cannot be recalled. Access TTL 15m; refresh cookie HttpOnly Secure SameSite=Strict narrow path /api/v2/auth; 30d absolute family expiration. CORS exact origins, credentials only on first-party origin; Origin/CSRF checks for cookie endpoints. Rotate high entropy refresh token hash atomically, consumed-token hash retained until expiry. Browser single-flight refresh across tabs via Web Locks/BroadcastChannel; concurrent reuse within 5s returns 409 REFRESH_IN_PROGRESS without issuing secret; retry with newly set cookie, otherwise sign in. Outside window revoke family and sockets; cannot reliably distinguish theft during grace, documented tradeoff. Logout current sid, logout-all epoch bump; clear cookie and local state. MFA enrollment recovery codes hashed, admin MFA recent within 12h (sensitive membership/security operations require step-up within 10m). Argon2id calibrated to infrastructure, minimum 12 chars password max 128, breached password screening, generic auth errors, per-IP/identifier rate limit and exponential throttling; verified contact challenge/reset 10m single-use, no enumeration. Contact changes reverify and notify old channel; recovery requires verified identity or support-reviewed proof. No production test credentials.

## 2. Authorization and privacy
Read membership from authoritative primary; no cache is ever sufficient to grant access (v1 has no membership cache; Redis is outside the v1 scope). Transaction fence per TDD; membershipVersion increments on mutations; no stale cache repopulation as authority. Every resolver verifies group, resource visibility, current membership, role, ownership; query predicates before pagination/search/count; reject cross-group refs. All source-derived entries inherit source authorization; if source missing/archived, deny except authorized archive/audit views. Events and push reauthorize current audience; no unrestricted clinical group room. Invite secret 32 random bytes base64url, SHA-256 hash, constant-time comparison, verified intended contact binding or admin approval for capped invite, rate limit per IP/user/token hash, redact request body. Admin-only invite list no token. Audit access/permission changes/downloads/corrections/exports; append-only writer identity and independently retained integrity-protected archive. Log request ID, operation, result, safe entity IDs; no token, signed URL, diagnosis, notes, patient names, contacts, file names or arbitrary before/after dumps in telemetry. Audit metadata allowlist action-specific changed field names, versions, reason codes, role transitions; detailed clinical history separate authorized domain revisions. Push generic text only, no diagnosis/medication/title; register token per session and revoke on logout; provider invalid token cleanup.

Patient consent/authority record before data entry: notice version, recorded authority, scope, patient/representative identity and review; verify legal authority when needed. Withdrawal freezes further access/sharing unless reviewed legal retention obligation; notify privacy staff and revoke group sessions/cache. Data requests verified, tracked and exported securely with short-lived authenticated access; corrections append history; deletion/retention review includes backups, files, logs and invites. Proposed retention: archived file 30d; invite tombstone 30d; idempotency 30d; queue 7d; other health/audit/backup retention must be explicitly approved by legal/privacy owner before production (not a legal compliance claim). No indefinite retention by default. Incident response: contain, revoke, preserve evidence, assess affected groups, notify as required by applicable law. No real patient data in prototype/test. Threat-model sign-off and jurisdiction-specific review required.

## 3. Secure file lifecycle
Request upload session with filename only for UI, expected MIME/bytes/checksum SHA-256, linkedTaskId/assignmentVersion if needed. S3 private staging object random key (no user filename/PHI). Prefer presigned POST policy exact key, content-length-range and content-type/checksum condition; TTL 5m. Session bound to user/group and unique key; recheck authorization on validation/commit. HEAD verifies size/checksum/object version; sniff signature and parse safely, antivirus sandbox, reject polyglot/malicious content, quarantine until clean. Copy validated exact version to immutable private key with restricted write permissions; never expose staging; repeated upload to staging cannot alter committed bytes. Commit consumes session with unique doc per upload, writes document/timeline/audit/outbox atomically. Retry status lookup on lost response; orphan cleanup after expiry, reconcile abandoned copy. Gateway `GET /documents/{id}/content` authorizes current session + visibility + archive status before streaming, safe content-disposition attachment or isolated preview origin, nosniff, no-store, no public URLs. Already downloaded bytes not retractable; no new streams after revocation authorization boundary. Archive immediate denial, restore before purge while no deletion lease; after 30d delete exact object versions (unless legal hold), audit tombstone. S3 versioning and backups retention reviewed; no unbounded file copies.

## 4. Offline synchronization
IndexedDB partition keyed by account and group; schema version; minimal read cache only (SOS, open handovers of today and the six days after it, active regimen, daily logs, authorized current-group roster with name/role/relation and ID/version only). Offline roster is read-only and stamped with snapshot freshness; never fetch live roster while offline or cache invite secrets, credentials or contact identifiers. Queue record `{idempotencyKey, userId, groupId, operation, targetId, payload, expectedVersion, assignmentVersion?, clientOccurredAt, enqueuedAt, state, attempts, nextAttemptAt, lastError?}`. Never store bearer/refresh tokens, S3 blobs, private doc metadata or audit in service-worker cache. App shell only cached, API network-only. Device lock and local cache expiry <=24h after last online session validation; no access after session expiry unless explicitly approved offline unlock policy (default lock after 15min without refreshed session; emergency access tradeoff reviewed). Queue durable 7d, expired commands marked needs-review, never silently applied. Encryption at rest using platform-protected keys where supported, not a claim against XSS/shared browser profile. Account switch/logout locks and purges local cache and queue with confirmation if pending; no cross-account replay. On reconnect auth first, check groups, purge revoked cache, show rejection count without clinical contents. Logout offline cannot revoke server instantly; lock locally and revoke on next authenticated online interaction; no claim of immediate remote logout. Local copies cannot be remotely erased offline. Browser multi-tab lock coordinates queue, BroadcastChannel invalidates cache. Reconnect sequence in 03. Pending dose actions displayed on the dose card as an explicitly unconfirmed local overlay scoped by user, group and dose ID; PENDING/SENDING/RETRY block duplicate actions. Confirmed dose and version are unchanged until acknowledged. On discard, rejection or acknowledgement remove overlay and render authoritative state; surface rejected action for review. FIFO per aggregate; use expectedVersion updated only if predecessor acknowledged and no external changes; if conflict, block dependent operations, preserve actionable failure. States PENDING/SENDING/ACKNOWLEDGED/RETRY/REJECTED/NEEDS_REVIEW; recover abandoned SENDING as retry same key. Network/429/503 retry with jitter, respect Retry-After; 401 single refresh, 403 reject, 409/422 user review. Re-fetch canonical state after replay. Never automatic dose retry with a new key. Explicit discard requires user confirmation, not silent loss.

### Offline client state presentation and recovery
| State | UI and data handling |
|---|---|
| Online / authorized | Render canonical snapshot and last successful sync; allowed writes use API |
| Offline / valid roster | Show cached authorized team read-only with stale label; no invite, role, remove or leave controls |
| Offline / no valid cache | Show unavailable/locked state and reconnect guidance; never represent absence as a real empty roster |
| PENDING/SENDING/RETRY dose | Display local intended status and last confirmed status; disable competing actions; link to Sync (since UI/UX step 17 the Sync drawer, opened from the header chip) |
| ACKNOWLEDGED | Clear overlay only after server confirmation; refresh authoritative dose |
| REJECTED/NEEDS_REVIEW | Show canonical state and review reason; no silent overwrite or reapplication |
| Discard | Explicit user confirmation; remove overlay, restore canonical view; cannot undo actual administration |
| Revoked/expired access | Lock or purge protected data and reject affected replay; no stale access grant |

Offline state does not guarantee current permissions or medication administration status. Native IndexedDB storage, cache lock, restart recovery and multi-tab isolation are production release tests. The prototype cannot guarantee server revocation while disconnected.

## 5. Dependency failure matrix
| Dependency failure | Safe behavior | Recovery |
|---|---|---|
| MongoDB unavailable | 503, no authorization/writes, stale UI visibly labeled | restore/majority primary, reconcile jobs |
| Reconcile worker or scheduled pass not running | domain writes still commit with their outbox event and job record; missed-dose marking, inbox notifications and sync revisions are delayed; dose reminders are lost if no pass runs within 45 minutes of the dose | next pass processes everything due; watch the schedule and outbox age |
| Optional Redis sign-in throttle unavailable (only when enabled; off in v1) | sign-in attempts are refused, never allowed unthrottled; no effect on authorization | restore Redis, or disable the throttle to fall back to the in-process per-address limit and MongoDB per-identifier counters |
| Worker crash / duplicate | lease retry, versioned CAS, deterministic job keys | reconcile unresolved doses and tasks |
| S3 timeout / invalid file | pending/quarantine; no committed doc | same session status/retry, orphan cleanup |
| Sync poll fails or the app is offline | no new changes shown; offline indicator and read-only last snapshot (at most 24 hours) | on reconnect: session check, snapshot, then replay of queued doses |
| Push unavailable | inbox authoritative, no guarantee of reminder | retry transient, remove invalid token, generic outage warning |
| Client timeout after commit | same idempotency key | canonical result or safe current state |
| Clock skew | server time authoritative, actual reported time bounded | review late entries, NTP monitoring |

API read timeout 10s, normal mutation 15s, file transfer separate 120s configurable; exponential backoff 1–60s jitter, max 5 interactive attempts; durable workers retry 8 then alert. Backpressure 429/503, circuit breaker for provider failures, no false success. Queue backlog/notification lag visible in operations dashboard. NFR and disaster recovery in 01/02. TLS all external/internal connections, encryption at rest Mongo/S3/backups (and Redis if a later release enables it), least-privilege service IAM, managed secrets and rotation, key rotation with overlap, CSP no unsafe inline production, XSS escaping, CSRF, dependency/SBOM scans, vulnerability patch SLA and security tests. Production deploy requires legal approval, verified restore, security test and documented load target results.

## Implementation increment (unverified)
The staging API remains bound to loopback and requires an isolated MongoDB Atlas synthetic database, a generated secret and an explicit synthetic-atlas stage flag. Fixture tokens expire after 15 minutes; server checks current session, membership, consent and admin MFA timestamp. This is not real identity verification. The UI retains tokens only in memory, locks views on disconnect and retains an unconfirmed online request in memory for same-key retry; durable offline storage, remote logout, refresh, session fencing, contact verification, MFA, file security and legal/privacy review are pending. Do not enter actual health data.

### Atlas connection security
Use a separate development Atlas project, a dedicated database user restricted to carecircle_synthetic, IP allowlisting or approved private networking, TLS certificate/hostname validation and a server-only secret. Do not allowlist all IPs or expose database credentials to the frontend. Use separate managed secrets and network policies for future production, rotate compromised credentials, and approve region, retention, backups and restore controls before real patient data. This change does not certify production privacy or compliance.

### Identity implementation increment — synthetic-only
Staging uses salted scrypt, normalized @example.test identifiers, bounded per-process/IP and persistent identifier counters, hashed operator-issued challenge, 15-minute JWTs, hashed rotating refresh tokens with five-second reuse grace, 30-day session expiry, session/epoch checks, logout and TOTP encrypted using a derived staging key. Auth POSTs require exact loopback Origin; refresh cookie HttpOnly SameSite Strict but Secure=false for HTTP loopback only, a deliberate staging deviation. Browser Web Locks coordinate refresh; no complete cross-tab account lifecycle guarantees. No real contact verification, Argon2id, breached-password screening, recovery, production key management, full audit of identity operations or distributed rate-limit verification. No production data until security/privacy approval and tests.

### MFA QR rendering
The enrollment QR encodes the existing pending-enrollment otpauth URI in the browser using a bundled dependency. It is not sent to any external QR generator, logged or persisted by the new component. No server route, enrollment lifetime, TOTP policy or storage changes. Treat QR and manual key as equally sensitive. Do not show confirmed-enrollment secrets again.

### Group management security increment
Candidate implementation applies current group membership and admin MFA step-up within ten minutes for invite/member mutations, hashes invite tokens and intended identities, bounds redemption attempts per account, and never returns stored token hashes. Server uses reserved fictional phone numbers or explicitly labeled public short codes for synthetic contacts; no verified contact claim. UI displays only redacted standard DTOs, pending invite token in component state, and online-only actions. Production IP/token rate-limit coverage, constant-time recipient comparison review, multi-tab revocation, durable retry and real consent remain open.

### MFA and invitation UX correction
Do not recover old invitation secrets. Rotate a pending secret using versioned admin mutation with recent MFA; preserve approved membership and pending requests. Applicant name/email is available only in admin pending approval list, no public/member roster disclosure. TOTP step-up is rate-limited, replay-protected and does not prolong session/token expiry. Browser retries an invalid access token once after refresh only if account AND session identifiers match; invalid/revoked refresh returns to login. Network uncertainty is not a confirmed logout. Group revocation clears old snapshot before fetching authorized groups; focus/poll are detection mechanisms, not instant socket revocation. No durable offline retry or production acceptance claim.

### Owner-approved encrypted invite recovery policy (staging)
Supersedes prior one-time-only/hash-only requirement for new/rotated invites. Keep token hash for redemption and authenticated encrypted copy under domain-separated JWT_SECRET-derived key; no plaintext persistence. Reveal only original creator with active admin membership, recent MFA and active invitation; audit read without token. Other admins may revoke, not retrieve/rotate. No browser persistence; row display on demand, clear on hide/unmount. Legacy hash-only secrets unrecoverable; never rotate merely to share an already-recoverable code. Production independent managed encryption key, rotation, earlier expiry cleanup and review of increased secret exposure remain release gates. Confirmed synthetic contacts are attested by member, not verified phone ownership. Password-only login remains allowed for verified non-admin without MFA; admin scope still requires MFA.

Known legacy codes may be protected only after creator/admin recent MFA and constant-time hash comparison, with existing invite version and idempotency checks. Never log supplied token. This does not change the shared code. Exposed codes must be rotated rather than remembered.

### Core workflow staging safeguards
Every new route uses authenticated current group scope, role/ownership checks, version/idempotency for writes and audit/outbox. Caregiver task access limited to assigned tasks; decline response is redacted and subsequent access denied. Vault references fail closed. Medication actions record synthetic events, never clinical guidance; missed means unconfirmed. Local worker rechecks active group and consent within group-fenced transactions and does not send external messages. Uncertain writes retain in-memory key in Sync, no durable queue. Full security, worker concurrency, and clinical safety validation remain required.

Notification listing, the unread count and mark-read require owner, current group and source permission; revoked or unreadable source excluded. A listed notification carries, beyond its type, only the handover's title and the display names of the member who made the change and of the new assignee, and only for a caller who may read that handover and while those people are still members of the circle; dose notifications carry no medicine or person. The person who made a change is never notified of it; recipients follow the role hierarchy (caregiver → family and admins, family → admins, admin → nobody above, plus the handover's creator and assignee), a caregiver is notified only of a handover assigned to them, and the care recipient only of reminders, cancellations and time changes for visits they attend unless they turn on all updates. Mark-all-read changes only the caller's own notifications and is audited as one account-level entry. No notification payloads cached offline. External delivery not enabled.

Timeline enrichment runs only after existing group and source authorization, with explicit allowlisted details. Never include raw source objects, private document IDs/URLs, identity credentials or invitation secrets. Removed group access still denies history. Legacy insufficient historical records remain partial rather than using current regimen values. No offline history storage.

### Vault candidate safeguards
Opt-in S3 public-block/versioning check, short-lived POST key/size/MIME/checksum, server rehashes bytes and checks signature, loopback ClamAV fail closed. Create-only promotion and exact version gateway, no active inline rendering. Recheck source authorization after I/O, audit downloads. Group/assignment fences and idempotent commit; private caregiver evidence only for own assignment, not general read permission. Cleanup disabled until reviewed, claim excludes restore, exact-version deletion, legalHold=false, orphan cleanup and audit. Hardened parsing/polyglot checks, production IAM/scanner isolation, legal hold operations, upload retry durability and live security/concurrency tests remain open. No real files/offline binary storage.

## Medication reminders and synthetic password recovery

The local worker creates a generic inbox reminder for active scheduled doses from the scheduled instant until the 45-minute unconfirmed deadline. It checks the current regimen revision and group membership, records the reminder in the same transaction as the inbox/audit/outbox intent, and never marks the dose taken. SENT means inbox creation only in staging, not external delivery. Obsolete reminders are hidden at read time. Missed alerts retain their separate deadline and manager-only audience. The reminder audience is all current care-circle roles; no push or clinical instruction is sent.

Forgot test password uses the existing password-reset API contract. Request is generic and rate-limited; no email is sent. The local operator may issue a short-lived code for a verified synthetic account with `node --env-file=.env server/issue-verification.mjs qa@example.test --reset`. Confirm consumes the purpose-bound code once, changes the password, revokes sessions and refresh tokens and retains confirmed MFA. Never share codes or real credentials. Real contact proof, MFA recovery, live transaction tests and production acceptance remain pending.

Privacy request intake is available from Account security and first-circle onboarding. The existing three privacy endpoints validate the contract, require current sessions, bind reads to the requesting account, support signed cursor pagination and deduplicate creation by request key. Requests optionally reference a currently authorized circle. Intake is not fulfillment: all new requests are PENDING, and no user API automatically erases/exports data, approves withdrawal or changes access. Staff review and approved retention/withdrawal procedures remain pending.

## Bounded raster preview (synthetic staging)

Active authorized PNG and baseline/progressive JPEG documents can be previewed in the vault using the existing authenticated content gateway. The browser checks MIME, byte length, header dimensions, and a 16-megapixel limit before decoding, then draws a reduced-size image to a canvas. No HTML, iframe, object URL or persistent browser cache is used by the preview. Closing the preview, switching circles or losing access removes the rendered preview; a previously authorized view cannot be remotely recalled. Since UI/UX step 7 (26 December 2026) the preview opens in a dialog and every refresh of the list checks it again: it stays only while the document is still listed for that person, unarchived and at the same version, and closes otherwise (including when the list cannot be loaded). Before, any refresh closed it, which with the 30-second background refresh meant within half a minute; a refresh that still lists the document does not fetch its content again. WebP remains download-only; a PDF has its own preview (next section). This is not a full hardened file parser or clinical viewer; live revocation and storage integration tests remain required.

## PDF preview (owner decision, 26 December 2026)

Until 26 December 2026 a PDF could only be downloaded, and this document ruled out rendering one in the page. The owner decided that a PDF must be viewable before it is downloaded. It is shown as pictures of its pages, under these rules:

- **Viewer.** Mozilla's pdf.js (`pdfjs-dist` 6.5.438, Apache-2.0) is bundled with the app and served from the app's own origin. Nothing is loaded from another host and the content security policy is unchanged (no `unsafe-eval`, no `wasm-unsafe-eval`, no new source). The viewer is downloaded the first time someone previews a PDF.
- **One audited read.** The content is fetched once through the same authenticated gateway as a download, which records `DOCUMENT_CONTENT_VIEWED`. Turning pages reads nothing more. The bytes stay in memory while the preview is open: no object URL, iframe, `embed`, `object` or persistent browser cache.
- **Checks before the viewer sees the file.** The recorded and returned type must be `application/pdf`, the byte length must equal the recorded size and be at most 15 MB, and the `%PDF-` signature must be within the first 1024 bytes.
- **Pictures only.** One page at a time is drawn to a canvas of at most 1600 × 2400 pixels. There is no text layer, link layer or form layer, so links, form fields, scripts, attachments and media inside the file have nothing to run in. Stamps, signatures and filled-in form values are drawn as part of the picture. XFA forms are off. WebAssembly is off; the viewer's plain-JavaScript decoders handle JBIG2 and JPEG 2000 scans.
- **Worker.** The file is parsed in a dedicated worker thread started from the app's origin and ended when the preview closes; the canvas is cleared.
- **What is not shown.** A PDF locked with a password is not previewed and no password is asked for; a file that is not a readable PDF says so. Download stays available in both cases.
- **Closing.** The same rule as the image preview: it closes when the document is no longer listed for that person, is archived or has a new version, when circles are switched or access is lost. A page already seen cannot be recalled.

Remaining risk and limits. The viewer parses files that circle members uploaded, inside the app's origin; it is not an isolated renderer on a separate origin. The mitigations are the malware scan before a document is stored (ClamAV, fail closed), the content security policy without `eval`, and keeping `pdfjs-dist` on a current release: security fixes to it must be applied promptly, like any dependency that reads untrusted input. The picture cannot be read by a screen reader and is not for diagnostic interpretation; the preview says so and points to Download. A browser too old for the viewer's "legacy" build shows "Preview unavailable" with Download. PDFs in East Asian scripts that rely on predefined character maps, and files without embedded fonts, use the maps and fonts shipped with the viewer under `/assets/pdfjs-<version>/`.

## Durable checklist retry journal increment (synthetic staging only)

Adds one encrypted IndexedDB slot for an already-authorized online checklist request.
Persist exact key, expected version, assignment revision, target and original boolean/timestamp
before sending; Web Locks serialize journal operations across tabs. Bind to SHA-256 of account
and session identity; same-origin nonextractable AES-GCM key stored alongside ciphertext.
This is not platform-protected key custody, protection against XSS or stolen profile, nor
a general offline queue. No credentials, notes, cached snapshots, document bytes, or medication
commands persisted. After successful online session and group discovery, restore only an
authorized group request; no automatic replay. Seven-day expiry blocks retry pending explicit
review/discard. Server reauthorizes each replay; confirmed action or revoked scope removes
local entry; terminal conflict/validation needs review. Explicit discard never undoes a
server action. Other commands retain existing in-memory handling. Offline recipient header
locked, protected account/onboarding panels hidden. No new offline writes, SOS, read cache,
FIFO batch replay, dose overlays or multi-tab UI invalidation claim. CC-053 remains unmapped;
CC-026/074 scoped coverage extended. Three new unit cases; existing real desktop/mobile lost
response test now reloads before retry, inspects encrypted envelope and confirms deletion.
Expected 414 tests if full isolated QA passes. Base bcc4cd2 / c125033; existing regression
workflows not interrupted. No new dependency, cloud provider, release or real patient data.

Look-up at session start (25 December 2026): the saved request is looked up when a session
starts, as part of loading the care circles. The look-up stays due until a circle load has
shown its result. Before, only the first load of a session looked, and a newer load that
overtook it (the window gains focus while the page starts, another tab signals a change, the
connection returns) skipped the look-up: the request stayed on the device with nothing on Sync
about it, and the next checklist save was refused with "Saved retry could not be prepared". A
first load that fails outright no longer loses the look-up either. Nothing else changes: no
automatic replay, the same expiry, the same review and discard.

## Pilot email verification increment (candidate)

Registration and password reset can deliver their six-digit codes by email when
`EMAIL_PROVIDER` is set. Real addresses register only if `CARE_CIRCLE_PILOT_EMAILS` invites
them; `@example.test` remains available. Responses stay generic and delivery happens after the
response. A persistent daily budget protects the provider's free quota. Without a provider, the
operator CLI is unchanged. Real delivery acceptance, contact-change re-verification, MFA
recovery and SMS remain pending. Normative requirements are unchanged.

Pilot notification email (17 December 2026): opt-in per account, default off. The scheduled
reconcile pass sends one digest per user per pass for notifications that are unread and still
visible under the inbox rules (shared `notification-visibility.mts`), to verified, invited,
non-fictional addresses only. Emails name event kinds and priority but no recipient, member,
medication or document names. Since 27 December 2026 each line links to the page it is about
(see "Page addresses" below, "Links in the notification email"). Delivery state is claimed atomically per notification
(PENDING → SENDING → SENT/FAILED; SKIPPED, EXPIRED, UNKNOWN), abandoned claims are never
retried so a crash cannot duplicate an email, provider outages are retried at most three times,
and a quarter of the daily email budget is reserved for identity codes. Logs carry counts only.
Push and SMS delivery remain pending.

Pilot deviation (16 December 2026): the hosted synthetic pilot may run the vault with
`VAULT_SCANNER=none` because its free host cannot run ClamAV. This skips only the antivirus
pass; files are marked NOT_SCANNED, users are told, and they become unavailable if scanning is
re-enabled. The requirement to scan before promotion is unchanged for any non-pilot use and
remains a release gate.

## Key ring and secret rotation (implemented 19 December 2026)

Every secret-derived key is derived per purpose (HKDF-SHA256) from `JWT_SECRET`: access-token
signing, authenticator-secret sealing, invite-code encryption, single-use invite binding, cursor
signatures, rate-limit counters, verification-code hashes and the optional Redis throttle (off in v1). The raw secret
is never used directly. Each key set has a short id carried in the access token header (`kid`),
as the first segment of every ciphertext and as `bindingKeyId` on bound invites. During a
rotation `JWT_SECRET_PREVIOUS` holds the retiring secret: tokens, cursors and bound invites made
under it verify; sealed values decrypt; new values use the current key only. `npm run reseal`
re-encrypts stored secrets under the current key so the previous one can be removed. Values
written before key ids existed stay readable through the raw secrets (legacy derivations) until
resealed or expired. Limits: this separates purposes and enables rotation; it is not an HSM or
managed KMS, and a compromise of the current secret still exposes every derived key until it is
rotated.

## Privacy request fulfilment (implemented 19 December 2026, pilot scope)

Owner decisions: the only reviewer is an operator at a terminal with the pilot `.env`
(`npm run privacy-admin`); there is no reviewer role in the application. Erasure is a soft
delete: the account row stays with `disabledAt`, `deletedAt` and the request id, the session
epoch is bumped and every session and refresh token revoked, MFA enrolments and the sealed
authenticator secret are removed, e-mail preferences cleared, pending invitations revoked, and
each circle membership ended as REMOVE_MEMBER would (open tasks released, members notified, audit
and outbox events) with a circle left empty archived. The operation refuses, writing nothing,
while the account is the only admin of a circle that still has other members
(`LAST_ADMIN_REQUIRED`). Consent withdrawal for one circle sets `withdrawnAt` on its consent
record, which `scope()` already treats as `CONSENT_REQUIRED` for every member and the
reconcile job as a stop signal; it does not delete the circle. Access and export requests open a
72-hour download window; the export is built on demand inside a snapshot transaction from the
requester's own records only, projected to plain JSON with credential, integrity and fence keys
removed and credential collections never read, and each download is audited. Every operator
write is audited as actor SYSTEM with the privacy request id. The CLI prints ids, names and
masked e-mail addresses only, and `--dry-run` executes the whole resolution inside a transaction
that is then aborted. The account row itself is soft-deleted (`isDeleted`, `deletedAt`) like every other deleted
record, so reads and unique indexes treat it as gone and the same e-mail address can register a
new account. Limits: records of a deleted account remain in the database (names in timeline and
audit rows, documents, notes); the requester is not notified of the outcome beyond the request
list; a production release needs real erasure or a documented retention basis from the legal and
privacy review.

## Soft delete is the only delete (owner rule, 19 December 2026)

Every collection deletes by setting `isDeleted: true` and `deletedAt` through the audited data
layer, and a soft-deleted document must behave exactly as a removed one everywhere: every read
skips it, and every unique index carries `isDeleted: false` in its partial filter so a deleted
document never blocks a new one with the same key (a deleted account's e-mail, a re-created
membership, a re-issued enrolment). Startup stamps `isDeleted: false` on documents that predate
the field and replaces a unique index that is still in its earlier definition; any other index
difference is reported and never repaired. Soft delete must not block any functionality.

## Account security (implemented 19 December 2026)

Recovery codes: ten per account, 60 random bits each, shown once and stored only as SHA-256
hashes (no key, so secret rotation leaves them valid); a code is removed atomically as it signs
in, counts as an authenticator confirmation, and is limited by the existing sign-in throttles.
The in-app confirmation (`POST /auth/mfa/step-up`, REST 2.14.0) also accepts one code, removed
under the same hash, epoch and enrolment guard, within the step-up limit (8 per account per 10
minutes); the audit row records `purpose` `SIGN_IN` or `STEP_UP`.
Generating codes and replacing an authenticator need an authenticator or recovery-code
confirmation in the last 10 minutes; replacement keeps the old secret until the new one is
confirmed. Password change needs the current password and, with an authenticator, a recent
confirmation; it ends every other session and refresh token and pending reset codes, and renews
the current session in place. Deletion is a privacy DELETE request reviewed by the operator
(Privacy request fulfilment above). Every account-security change writes an account-level audit
row (no circle id) and appears in the owner's data export.

## v1 scope amendment — Redis, BullMQ and Socket.IO (owner decisions, 16 and 19 December 2026)

Redis, BullMQ and Socket.IO are not part of v1 (design in 02, polling contract in 03). Security
and operations consequences:

- **Authorization is unchanged.** Every read, including the sync poll, resolves the current
  session, membership and consent from MongoDB. There is no cache or socket room that could hold
  stale access.
- **No push channel to secure.** There is no socket origin allowlist, handshake or room
  membership in v1; the socket and push rules in this document apply when a later release adds
  those channels. Device-token endpoints answer 501.
- **Notifications are in-app and email only.** Reminders and alerts are best effort and depend
  on the reconcile pass; the app must keep telling users not to rely on it for emergencies.
- **Operations:** the things to watch are the scheduled reconcile run (GitHub pauses schedules on
  inactive repositories and may delay runs), outbox age and email budget. A queue dashboard and
  Redis alerts are not needed.

## Emergency view: what leaves the app (UI/UX step 3, 25 December 2026)

The Emergency view reads only the snapshot already on the device; it makes no request of its own
and adds no API. Three of its controls hand data to something outside Ovi, each only when the
person presses it:

- **Call links** (`tel:`) exist in the real flow only (`dialLinksEnabled` in `src/app-mode.mts`).
  The synthetic flow shows numbers as text, because its numbers are fictional and a tester must
  not be able to ring 112 from a test screen. A number becomes a link only if it is a complete
  Indian mobile or landline number in stored form, or 112, 108 or 102 (`telHref` in
  `src/emergency-rules.mts`); anything else stays text. The link opens the device's dialler; Ovi
  places no call and contacts nobody.
- **Directions** opens Apple Maps on Apple devices and Google Maps elsewhere, in a new tab or the
  maps app, with `rel="noopener noreferrer"`. Only the preferred hospital's text is sent, as the
  destination; no coordinates, no account or recipient identifier, and no referrer (the page sets
  `referrer` to `no-referrer`). No map is embedded and no key is used, so the content security
  policy is unchanged.
- **Share emergency details** asks for confirmation, then gives the device's share sheet a plain
  text of the recorded details (or copies it where the device cannot share). After that the text
  is outside Ovi's control; the confirmation says so. Nothing is logged about where it went.

The policy number can be copied to the clipboard. None of these actions writes an audit row,
because none changes or newly reads a record on the server.


## Emergency details kept on this device (UI/UX step 4, 25 December 2026)

Owner decision (25 December 2026): after more than 24 hours without a connection, and with no
session at all, the SOS details must still open as they were when the connection was lost. This is
the "explicitly approved offline unlock policy" that section 4 allows for, and it covers the
emergency details only. Everything else keeps the rules of section 4: the offline workspace still
locks after 24 hours, and nothing but the emergency details is readable without a session.

**What is stored.** One record per care circle, written when that circle's snapshot loads
(`app/src/emergency-card-rules.mts`, `cardFromSnapshot`): the recipient's name, date of birth,
gender, blood group, allergies and conditions; the emergency contacts (name, type, numbers, note,
priority); the preferred hospital; the insurer, policy number and TPA number; the active medicines
(name, dose, instructions); the circle's time zone; and the server time of that snapshot. Fields
are copied one by one, so nothing else in the snapshot can be stored: no handover, dose log,
document, member, role, record id or version, and no token of any kind. A stored record is
checked field by field before it is shown (`parseCard`); a record of any other shape is ignored.

**How it is stored.** IndexedDB database `carecircle-emergency-card-v1`, the same way as the
offline dose queue: AES-GCM with a key the page cannot export, stored beside the ciphertext, and
the account and circle bound in as authenticated data. This hides the contents from someone
browsing the device's storage. It does not protect against script running on the Ovi origin, and
it is not a lock: **anyone holding the unlocked device can open the saved details without signing
in**, by opening Ovi with no connection. That is the trade-off the owner accepted for an emergency
card, and Settings says so in those words.

**When it is shown.**
- Signed in, no usable records (still loading, or offline past the 24-hour limit): the SOS button
  opens the saved copy of the open circle, labelled "Saved on this device · last synced …".
- Not signed in, and the server could not be asked about the session (no connection, or it
  answered with a failure of its own): the sign-in screen lists the saved circles, each with an
  SOS button. Nothing of the details is on the sign-in screen itself beyond the recipient's name
  and the sync time.
- A saved copy is read-only: no "Add now", no editing. Call links follow the flow remembered from
  the last visit, so the synthetic flow still offers none.

**When it is erased, and when it is kept (roadmap step 8, REST 2.21.0).** The copy is erased when
access is withdrawn or cannot be confirmed, and kept when a session simply ran out.

Erased:
- sign-out on this device, including "Sign out of all devices", also when the session had already
  run out;
- the server answering 401 `SESSION_REVOKED` at page start or later: the session was withdrawn
  ("Sign out of all devices" or a password change on another device, the account closed, a
  renewal token used twice), or the server does not know it;
- the server answering 401 `INVALID_TOKEN` to a renewal, which means the browser presented no
  usable cookie;
- another account signing in on the device (that account's own cards are then kept instead);
- the account no longer belonging to the circle, the next time its circles load (skipped while
  the circle list is only partly loaded);
- switching off "Keep emergency details on this device" in Settings → Privacy and data. The
  switch is per device (`localStorage` key `ovi.emergencyCard`), on by default, and other open
  tabs follow it.

Kept:
- the server answering 401 `SESSION_EXPIRED`: the session reached the end of its 30 days and
  nobody withdrew it. The person is signed out; the sign-in screen lists the saved circles under
  "Your session has ended, so you are not signed in", each with its SOS button, and signing in
  again continues with the same copy;
- a lost connection, a timeout or a 5xx, as before: these are not refusals.

How the server tells the two apart (`app/server/session-state.mts`). A session lasts 30 days from
sign-in. For 365 days after that the server keeps the hash of the session's newest renewal token,
and the browser keeps presenting its cookie, which renews nothing once the session has ended. A
renewal request for such a session answers `SESSION_EXPIRED` and leaves the cookie in place; the
same request answers `SESSION_REVOKED` and clears the cookie as soon as the session, the token or
the account has been withdrawn, so a later "Sign out of all devices", password change or account
closure still reaches a device whose session had already run out. Withdrawal always wins over
expiry. After the 365 days the server no longer knows the device and refuses it as withdrawn, so
the copy is erased the next time that device starts the app online. Earlier renewal tokens of a
session are still deleted when the session ends; only token hashes are kept, never a token.

When one tab erases everything, the other open tabs are told at once and ask the server whether
their own session still stands: a tab whose session ended with the first one is signed out too,
and a tab with a session of its own stores its copy again. Two tabs never overwrite a newer copy
with an older one.

Known limits. A member who was removed from a circle, and whose session then ran out before the
device next loaded its circles, keeps that circle's copy until they next sign in on that device:
only a signed-in session can check memberships. A device that is lost keeps its copy until it next
reaches the server: local copies cannot be erased remotely (section 4). Anyone holding the
unlocked device can open the copy from the sign-in screen.

**Offline app shell.** `app/public/sw.js` is a service worker registered by built apps only
(`app/src/offline-shell.ts`). It stores the page, the script and style files the page names, and
the icons, in the cache `ovi-shell-v1`, so the app opens with no connection. It never handles a
request to `/api` or `/health`, a request to another site, or anything but `GET`; no record, token
or server answer passes through it. The page is fetched from the network first (the stored copy is
used when the network fails, takes more than five seconds, or answers 5xx), so a release is picked
up on the next online load, and a release is stored only when all of its files could be stored.
Each file is stored as soon as it arrives: every response is `no-store`, so an unread one keeps
its connection open, and holding several at once uses up the browser's connections to the site.
The content security policy is unchanged: the worker is same-origin script.

**Session renewal.** A renewal that gets no answer is no longer treated as a failed session: the
records stay on screen (read-only if the server is unreachable) and the renewal is tried again.
Before this step it blanked the workspace.

**Privacy notice.** The versioned consent notice was not changed in this step. It does not yet
say that emergency details are kept on the devices of circle members; adding that sentence is an
owner and legal decision and needs a new notice version.

## Handover places: what the maps link sends (UI/UX step 5, 25 December 2026)

A handover's place has the same maps link as the preferred hospital in the Emergency view, with
one addition decided by the owner: a link that someone pasted into the handover opens exactly as
pasted. It is used only if it parses as an `https` link (`placeLink` in `src/map-links.mts`);
anything else, including `http`, `javascript:` or free text, is ignored and the link falls back to
directions built from the place's name and address. The form refuses a non-https link before it is
saved. The link opens in a new tab or the maps app with `rel="noopener noreferrer"`; only the
place's text is sent, never coordinates, an account or recipient identifier, or a referrer. A
pasted link is content written by a circle member (an admin or family member), shown to the other
members of that circle only.

## Logging (UI/UX step 9, 26 December 2026, REST 2.22.0)

Before this step only server failures (5xx) were printed, as free text; refused and successful
requests printed nothing, and the screen logged nothing.

**Privacy rule.** Logs hold identifiers, codes, counts and stack locations. They never hold
anything a person typed or any secret: no password, one-time code, token, cookie, e-mail address,
phone number, name, medicine name, note, document title, error message, query string, or request
or response body. The audit trail stays the record of who changed what; logs are for finding
faults. The rule is enforced in one place, `app/server/log.mts`, and not left to each caller: a
field is written only if its name is on the list there and its value has that field's shape (an
id, a plain word starting with a letter, an upper-case code, a whole number, a switch, a route,
or stack frames with a file location). Anything else is left out of the line. An error is logged
as its class, its code and where it was thrown, never its message, because driver and parser
messages can quote stored values.

**Server.** One JSON object per line on standard output, which the host collects.
- Every request has one line when its answer has been sent (`app/server/request-log.mts`):
  `time`, `level`, `event: "request"`, `requestId`, `userId` and `groupId` when known, `method`,
  `route`, `status`, `durationMs`.
- `route` is the path without its query string, with every id written as `:id` and every other
  segment that is not a short route word written as `:value`, so an invitation code or anything
  else in a path is never logged.
- A refused request (4xx) is a warning carrying the error `code`. A failed request (5xx other
  than 501) is an error carrying `errorName`, `errorCode` and `frames`. An answer that took one
  second or longer is a warning with `slow: true`. A connection closed before the answer is a
  warning with `aborted: true`.
- Health checks, the screen's five-second poll (`sync-status`, `unread-count`) and files of the
  built app are written only at `debug` level when they succeed; a refusal or failure of any of
  them is always written.
- Sign-in, authenticator confirmation, invitation, upload and scan outcomes are read from their
  own request lines (route, status and code). Events outside a request have their own lines:
  `startup` steps, `job` summaries of the reconcile pass and the notification e-mails (counts
  only), and `email` hand-over outcomes (a fixed word such as `VERIFY_SENT` or
  `PROVIDER_REJECTED`).
- `LOG_LEVEL` chooses `debug`, `info` (default), `warn` or `error`.
- The operator command-line tools (`privacy-admin`, `issue-verification`, `reseal`, `seed`) still
  print plain text for the person running them.

**Screen.** `app/src/logger.ts` is the only module that may print (lint rule `no-console`).
- Errors nothing caught, promises nobody handled and failed renders are reported to
  `POST /api/v2/client-logs`, which writes them as `event: "client"` lines in the same stream.
- A report holds the error's class, up to eight stack frames in the app's own files, the name of
  the open view and, when the error came from a failed request, that request's id. It never
  holds the error message. A lost connection, a timeout, a cancelled request and a refusal (4xx)
  are not reported. The same problem is sent at most once a minute and a screen sends at most
  five reports a minute.
- The endpoint takes no token (a screen can fail before sign-in), accepts the app's own origin
  only, allows 20 reports a minute per address, validates the fixed shape and stores nothing.
- A failed render shows a plain screen with a Reload button instead of a blank page.

**Reference codes.** Every response carries `X-Request-Id`. After a server failure the error
message on the screen shows `Reference` and the first eight characters of that id; the crash
screen shows the reference of its own report. Searching the log for those characters finds the
line. The reference identifies a request, not a person.

**Retention.** The app keeps no logs itself. How long lines stay readable is the host's setting:
Render's documentation lists 7 days for a Hobby workspace, 14 for Professional and 30 for
Organization, drops lines beyond 6,000 a minute per instance, and offers log streams to another
provider for longer retention (checked 26 December 2026).

## Getting started list: what the device keeps (UI/UX step 15, 26 December 2026)

The simple view of a care recipient (UI/UX step 28) keeps one value per person and circle in
`localStorage` under `ovi.simple-view.v1:<user id>:<circle id>`: `full` once the person has chosen
"Show the full app"; the key is removed again by "Back to the simple view". It is built only from
two 24-character record ids, holds nothing else and is not sent to the server. It changes only what
the screen shows: every request is still decided by the person's role on the server.

Light or dark colours (Settings → Appearance, UI/UX step 25) are kept per device and browser in
`localStorage` under `ovi.theme.v1`: one of `device`, `light` or `dark`, nothing else. The value
is read strictly (`readChoice` in `app/src/theme-rules.mts`; anything else means "Same as device"),
is never sent to the server and is not removed at sign-out, because it describes the device, not
the person. If the browser refuses storage the choice applies until the page is closed.

The "Getting started" card on Overview makes no request of its own: it counts emergency contacts,
medicines, members and open handovers in the records the page already holds.

It keeps one small record per person and circle in `localStorage`, under
`ovi.getting-started.v1:<user id>:<circle id>`: whether the list is folded, and which of its four
items were seen done (`contacts`, `medicine`, `invite`, `handover`). Nothing else: no name, no
contact, no medicine, nothing a person typed. The record is read strictly (`parseStartMemory` in
`app/src/first-run-rules.mts`); anything unexpected in it is dropped, and a key is built only from
two 24-character record ids.

**Not cleared on sign-out** (for the owner to confirm). Clearing it would unfold the list and
forget its ticks at every sign-in. It tells someone who inspects the device's storage that an
account id belongs to a circle id, and which of four set-up steps were done; the emergency-card
setting and the remembered flow are kept on the same terms. It grants nothing: the list is drawn
only for a signed-in administrator from records the server returned.

## Invitations by email: what is stored, sent and shown (UI/UX step 16, 26 December 2026, REST 2.23.0)

Owner decisions of 26 December 2026: an administrator may invite by email, several addresses at a
time; Ovi sends the email itself; the invited address is shown in full to the circle's
administrators; the invited person sees only the name of whoever invited them.

**What decides who may join.** Unchanged: the keyed hash of the address (`intendedIdentifierHash`)
is compared with the verified address of the account that presents the code. A code that leaks
is useless to anyone else, which is why an invitation by email joins without approval. A code
with no address can be used by whoever holds it, so each use is only a request that an
administrator approves or rejects, also when the code has one use.

**What is stored.** The invited address is kept with its invitation, encrypted
(`intendedEmailEncrypted`, AES-256-GCM under the invite key, bound to the invitation, circle and
creator ids and to a fixed word, so a stored code cannot be read as an address or the other way
round). Before this step only the keyed hash was kept. The address is returned as `email` in the
administrators' invitation list and nowhere else; it is not in the snapshot, the timeline, the
audit log, the request log or a privacy export. It goes when the invitation is purged (33 days
after creation) and at once when the inviting account is deleted. The re-encryption script
(`npm run reseal`) covers it.

**What is sent.** One email per invited address, never one email to several addresses and never
with CC or BCC. It carries: the inviter's display name (not their address), the circle's name,
the role in plain words, the link, the code, the address it works for and the expiry date. It
carries no health detail, no other invited person and no member of the circle. Names typed by
people are reduced to one line and escaped. The link is `<public origin>/#invite=<code>`: the
code is in the fragment, which a browser sends to no server, so it reaches no access log. A link
is made only for an https origin (or localhost).

**No limits yet (owner decision, 27 December 2026; REST 2.23.1).** The app sets no limit on how
many people a circle invites: the limits of 2.23.0 (twenty pending invitations per circle, forty
invited addresses a day per administrator and per circle) are removed. One request carries up to
50 addresses, which is the size of a request and not a rule about people; more take more
requests. What this leaves open, to decide before real users: an administrator's account, or a
stolen session of one, can make the app email invitations to any number of addresses until the
sending budget below runs out.

**The sending account's daily quota** is not an app rule and stays: invitation emails draw on
the notification share of the daily sending budget (three quarters of `EMAIL_DAILY_LIMIT`), so
they cannot use up the sends kept for verification and password reset codes. When it is used up
an invitation is still created and answers `DAILY_LIMIT`; its code can be passed on by hand. The
answer to the
create request says what became of each email; an email that could not be sent never undoes its
invitation. Fictional `@example.test` addresses are never emailed, and in the synthetic flow only
addresses on the pilot list are. Automated QA runs have no email provider, so every invitation
there answers `EMAIL_UNAVAILABLE`.

**Log.** One line per send with the channel `invitation` and a fixed outcome word
(`INVITATION_SENT`, `DAILY_BUDGET_EXHAUSTED`, a provider failure code); never an address, a name
or a code.

**One care receiver.** A circle's care receiver is a member with that role, a pending invitation
for it, or the creator who recorded consent as `SELF` while they are still a member. In each case
a further care receiver invitation, a role change to care receiver and an approval into that role
answer 409 `CARE_RECIPIENT_EXISTS`. Confirmed by the owner on 27 December 2026: once a `SELF`
creator has left the circle, the place counts as open again.

## Invitation links on the device (UI/UX step 16 part 2, 27 December 2026)

An invitation link is `<origin>/#invite=<code>`. The fragment is sent to no server, so the code
reaches no access log; this section says what the screen does with it.

- **Out of the address at once.** When the app starts, or the address changes while it is open,
  a fragment that is exactly `#invite=` plus a complete code (43 characters of the code alphabet)
  is taken out of the address bar with `history.replaceState`, so it is not left on screen,
  bookmarked or copied with the address. Any other fragment is left alone.
- **Kept for the tab.** The code is kept in `sessionStorage` under `ovi.invite-link`, so that it
  is still there after signing in or registering, which may reload the page. This is the one
  place the screen stores an invitation code; the waiting-for-approval marker beside it still
  holds an account id only. Tab storage ends with the tab. The value is read strictly: anything
  that is not a complete code is ignored.
- **Removed** as soon as the code is used, when the person chooses "Enter a different code", or
  when they go back from the join screen. It is not removed on sign-out, so that a person who
  signed in to the wrong account can sign in to the right one and still join.
- **QR code** (UI/UX step 23). A code to share is also shown as a QR code of its link, and can
  be saved as a picture (`care-circle-invitation.png`). Both are drawn on the device
  (`app/src/invite-qr.mts`, `qr-matrix.mjs`); nothing is fetched and nothing is stored. Only
  this app's own invitation link is ever encoded: a complete code, on the app's origin over
  https (http only on this computer). The picture's two lines name no person and no circle.
  Whoever has the picture can ask to join, as with the link; every such request still waits
  for the administrator's approval, and the dialog says to send the picture privately. An
  invitation by email has no QR code: it works only for one address and the app sends it.
- **One press, not none.** Opening a link never joins by itself: the person presses "Join
  circle". A link is something another person sent, and following it must not change anything
  before the person has seen what it is.
- **What the person sees.** The join screen shows no circle name, no member and no other invited
  person: the server has no request that describes an invitation before it is used. The
  invitation email names the inviter and the circle.
- **Who it works for.** Unchanged and decided by the server: a link sent by email works only for
  the account verified with that address (404 `INVITE_NOT_FOUND` otherwise, said in words on the
  screen); a shared code makes a join request for an administrator.
- **What a holder of the unlocked device can do.** With the tab still open and the code not yet
  used, they could join as whoever signs in. For an emailed invitation that is only the invited
  account; for a shared code it is a request an administrator still has to approve.

## Profile pictures (31 December 2026, REST 2.26.0)
- **Who may see one** (owner decision): the person; the active members of a care circle the person is an active member of; the primary admin of a circle the person has asked to join, while that request waits. Leaving or being removed from a circle, and a request that is approved, rejected or withdrawn, end that access at the next request. "No picture" and "not allowed" answer alike (404), so the answer does not say whether someone has a picture. The rule is `pictureVisible` in `app/server/picture-rules.mts`.
- **What the server keeps**: a square JPEG of 64 to 512 pixels a side and at most 60,000 bytes, with its metadata removed: of a JPEG's segments only the JFIF header, the tables, the frame and the scans are kept, so Exif (camera, time, location), colour profiles, embedded thumbnails and comments never reach the database, also when a request is written by hand instead of by the app. Anything that is not such a JPEG is refused; the bytes are never decoded or run on the server.
- **What leaves the device**: only the framed square, shrunk to 256 by 256 pixels and drawn again on a canvas. The chosen photo is opened in the browser and never uploaded.
- **Where it is kept**: in the database, collection `profile_pictures` (one row per account, keyed by the account's id), apart from the account so that no other read of the account carries the bytes. Removing the picture unsets the bytes; deleting the account unsets them and then deletes the row like every other record; a privacy export includes the picture as base64 text.
- **On the device**: pictures are held in memory only, by person and version, and forgotten at sign-out. Nothing is written to storage, and the offline emergency details carry no pictures.
- **How it is served**: as base64 text inside an authenticated JSON answer, never from an address of its own, so a picture cannot be opened or linked to without a session. The page shows it as a `data:` image, which the content security policy already allowed.
- Setting and removing a picture write `ACCOUNT_PICTURE_SET` and `ACCOUNT_PICTURE_REMOVED` to the audit log, without the picture.
- No limits are set on how often a picture may be changed (owner rule: no restrictions in the app yet).

## Place search and the map frame (2 January 2027, REST 2.27.0)

Owner decisions of 31 December 2026 and 2 January 2027: the place picker uses Google Maps; the
map runs in a closed-off frame; the search runs through this server.

- **What reaches Google from a search**: the text typed into the search box, a random session
  id, and, for a chosen place, its Google place id. It is sent by the server (`server/place-search.mts`), so Google
  receives no account, no care circle, no device and no network address of the person. Results
  are biased to India by a fixed box, not by where anyone is.
- **What is kept**: nothing. A search is not stored, not written to the timeline or the audit
  log, and not logged: a failed call to Google logs the step and Google's status code only. Both
  searches are POSTs, so typed text and place ids never appear in an address or a hosting log.
- **Who may search**: active members of the care circle in the path, with the same session
  checks as every other read. Each person may make 40 searches a minute and 500 a day, counted
  in memory (`server/places.mts`), so one account cannot use up the Google allowance.
- **Two keys.** `GOOGLE_MAPS_SERVER_KEY` is a secret: it is sent to Google in a header, never
  to a browser, and in Google Cloud it has no website limit and is limited to Places API (New).
  `GOOGLE_MAPS_BROWSER_KEY` is public by nature (a page that shows a map must carry it): it is
  limited to this site's address and to Maps JavaScript API.
- **What Google's answer may put on a screen**: a place id of letters, digits, `_` and `-`, a
  name and a one-line detail or address cut to a fixed length with control characters removed,
  and a latitude and longitude on the globe (`server/place-search-rules.mts`). Anything else in
  the answer is dropped, and the screen shows these as text.
- **Stored place data (owner decision, option A; REST 2.28.0).** A handover's place and the
  preferred hospital may keep a Google place id and a pin (`server/place-rules.mts`). The place
  id is kept. A pin the person put there (`PERSON`) is their own and is kept. A pin left where
  Google put it (`GOOGLE`) is served for 30 days from the moment the server stored it and is
  left out of every answer after that; the moment is the server's and cannot be set or pushed
  forward by a request. The address is the person's text, filled in as a suggestion. The same
  holds for a care circle's saved places (REST 2.29.0). **The 30 days are also kept in the
  database** (`server/place-pin-job.mts`, run with every reconcile pass): from the 25th day the
  job asks Google for the place's position again by its place id and stores the fresh one; it
  removes a pin when Google no longer knows the place, and when the 30 days are over and no
  fresh position could be had (no key, Google unreachable, no place id). That request carries
  the place id only. The job raises no version and notifies nobody. For the legal review
  before real users: whether an address confirmed without a change, and a moved pin, count as
  the person's own.
- **A pasted maps link** (`server/map-link-rules.mts`, `resolveMapLink` in
  `server/place-search.mts`; REST 2.31.0). The picker's search box also takes a link. It is
  read on the server, as text: only links of Google Maps and Apple Maps are read, and only a
  position (or a place's name) is taken from one. A short link (`maps.app.goo.gl`, `goo.gl/maps`)
  says nothing by itself, so the server asks that host where it leads: one request that
  follows nothing automatically, reads the `Location` header and no body, and goes on only
  if the next address is again a maps link it knows, four steps at most. So the request
  cannot be pointed at any other host, inside or outside. Google receives the short link from
  Ovi's server and nothing about the person. The link is not stored and not logged.
- **"Use where I am now"** (`app/src/PlacePicker.tsx`). The device is asked for its position
  only when the person presses that button; the browser asks their permission. The app's
  `Permissions-Policy` therefore allows `geolocation` for Ovi's own pages (`self`) and for
  nothing else: the map frame, which has no origin, cannot ask. The position goes to the map
  frame so the map can show it, and to Ovi's server only as the pin of a place the person
  then saves. It is never read in the background.
- **The hospital's place on the device** (`app/src/emergency-card-rules.mts`). The emergency
  details kept on a device now include where the preferred hospital is, so directions work
  without a connection: its address, its Google place id, and its pin only when the person
  placed it. A pin that came from Google is never written to the device, because a card has
  no end date and such a pin may be kept for 30 days; the place id lets the maps app find
  the hospital by name instead. A stored card whose place has any other shape is refused whole.
- **One message in the map frame's console, traced on staging on 2 January 2027**: Google's
  code tries to listen on the page around the frame and the sandbox refuses it ("Sandbox
  access violation"). That refusal is the frame doing its job; the map, the pin and the
  messages to the app work. It is the "Script error." noted during the proof.
- **What a directions link carries** (`app/src/map-links.mts`): for a place with a pin, the
  position, and for Google Maps the place id; otherwise the place's name and address as before.
  The link opens the device's maps app; nothing is sent from Ovi's servers.

**The closed-off map frame** (`server/place-frame.mts`, served at `/place-frame` when
`GOOGLE_MAPS_BROWSER_KEY` is set), built as proved on 2 January 2027 (test pages of pull
request #44, since removed; Chrome on Windows step by step, Firefox and Safari reported working
by the owner):

- The app's page keeps its policy with one change, `frame-src 'self'`, and keeps
  `Cross-Origin-Embedder-Policy: require-corp`. Google's code is not allowed on it.
- The frame is a page of this server with a policy of its own and nothing of Ovi's in it:
  `default-src 'none'`; `script-src 'nonce-…' 'strict-dynamic' https: 'unsafe-eval' blob:`;
  `style-src 'nonce-…' https://fonts.googleapis.com`; `img-src` and `connect-src` for
  `https://*.googleapis.com`, `https://*.gstatic.com` and `https://*.google.com` (images also
  `https://*.googleusercontent.com` and `data:`; connections also `data:` and `blob:`);
  `font-src https://fonts.gstatic.com`; `worker-src blob:`; `frame-src https://*.google.com`;
  `base-uri 'none'`; `form-action 'none'`; `object-src 'none'`; `frame-ancestors 'self'`. It
  cannot connect to Ovi's API at all.
- It is sandboxed without `allow-same-origin`, twice: by the frame element (`sandbox="allow-scripts
  allow-popups allow-popups-to-escape-sandbox"`) and by the same `sandbox` rule in its own
  policy, so it is closed off even when opened directly. Its origin is `null`: it cannot read
  the page around it, Ovi's saved data or its cookies. The popups are for Google's own "Terms"
  and "Report a map error" links.
- It sends `Cross-Origin-Embedder-Policy: require-corp` itself, and `Referrer-Policy:
  strict-origin-when-cross-origin` so that Google can check the browser key against the site.
- The two pages talk only by `postMessage`. The app's page accepts a message only from that
  frame's window with origin `null`, and reads only fields it knows. The frame accepts a message
  only from the window that holds it, at this site's own address. The frame says `loaded` (its
  code runs), `ready` (the map has drawn), `moved` with a position (the person moved the map
  under the pin, or tapped a spot) and `failed` with a reason; the app says `show` with a
  position. Because a closed-off frame has no address, the app's `show` cannot be addressed to
  one: it carries a position and nothing else. The frame does no searching and holds no care
  data; a position the app asked it to show is never reported back as moved.
- **The limit that was found.** Inside that frame the map works with the website-limited
  browser key, but Google refuses Places requests ("Permission denied on the service"), because
  a frame with no address of its own cannot be matched against the key's website limit. With
  the limit removed for a test every step passed. Hence the search through the server; the
  browser key stays limited to the site.

## Page addresses (UI/UX step 19, 27 December 2026)

Every page of the signed-in app has an address after "#", for example
`#/c/<circle id>/handovers/<handover id>` (`app/src/route-rules.mts`; the list is in `docs/05`,
"Page addresses").

- **Sent to no server.** The part of a URL after "#" is not part of any request: it reaches no
  access log, no log line of ours and no `Referer` header. The problem report the screen sends
  (`POST /client-logs`) carries the name of the open view, as before, and never the address.
- **Ids and page names only.** An address holds the care circle's id, a page name and, for one
  handover, medicine or document (since UI/UX step 22), its id. Ids are the server's opaque 24-character ids. It never holds a recipient's or
  a member's name, a handover's title, a medicine, a date or any other care content. Anything in
  the place of an id that is not 24 hexadecimal characters is not an address.
- **An address is not access.** Every record is still read from the server with the person's
  session, under the same checks as before. Someone given a link to a circle they are not in is
  told "That care circle is not available to this account." and sees nothing of it; a handover,
  medicine or document they may not read is answered the same way as one that does not exist.
- **A document's address reads its record, never its content.** Opening
  `#/c/<circle id>/vault/<document id>` asks for the document's record (title, category, date,
  type, size, sharing), which is not a recorded read. The content is read, and that read
  recorded, only when the person presses Preview or Download; a reload or a link cannot cause it.
- **Where it stays on the device.** In the address bar, and in the browser's history and its
  suggestions, together with the tab title. The title is the page and the product only
  ("Handovers · Ovi"), never a person's or a circle's name. Each history entry also carries a
  small number that this app writes to tell which way Back and Forward moved; nothing else.
- **The address does not outlast the session.** When nobody is signed in any more (signed out,
  session withdrawn or run out, also found out at the next start), an address this app wrote is
  taken out of the address bar, and whoever signs in next starts on Overview. The app tells its
  own addresses from a link the person opened by the number it writes on its history entries; a
  link opened while signed out carries none and is kept through sign-in. The browser's history
  of the tab is the browser's own and is not erased: it holds the ids and page titles described
  above.
- **Opening a page is not an action.** Following an address only shows a page. Nothing is
  changed, sent or joined by it, and it never opens a document's content by itself: a preview
  is not part of an address, so a reload or a link cannot cause a recorded read.
- **Links in the notification email** (owner decision, 27 December 2026;
  `app/server/notification-links.mts`). Each line of the email links to the page it is about: a
  handover on its own, Medications for a dose, Team for a request to join; the email closes with
  a link to the Notifications page. A link is the app's origin plus an address of the forms
  above, so it holds the care circle's id, a page name and, for a handover, its id. A dose, a
  join request and a member are never identified. The email still names no recipient, member,
  medicine or document. The ids are read from the stored notification, only for notifications
  the inbox would still show that person. A link grants nothing: the page is shown to whoever
  signs in, under the usual checks. If the email provider rewrites links to count clicks, it
  sees these ids; they identify nothing outside Ovi.
- **Invitation links are separate.** `#invite=<code>` is still taken out of the address at once
  and handled as described above; the page-address code leaves it alone.
- **What a holder of the unlocked device can learn** from the history after sign-out: that Ovi
  was used, which kinds of pages were opened, and opaque ids. To read anything they must sign in.
