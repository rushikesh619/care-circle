# CareCircle changelog

## Unreleased — synthetic staging foundation
- Care recipient profile and SOS (Phase 5a, AC-09): the profile form now records date of birth, gender and insurance (insurer, policy number, TPA test phone) next to blood group, allergies, conditions and hospital. The SOS card always lists eight fields (date of birth with age, gender, blood group, allergies, conditions, preferred hospital, doctor, insurance); anything not recorded reads "Unknown" and is styled apart, and an explicitly empty list reads "None known". The server validates the profile (`server/recipient-rules.mts`): a real date of birth, not in the future and at most 130 years back; trimmed lists without repeats; blank hospital or insurance stored as unknown; a field left out of an edit keeps its value and nothing is defaulted. No contract change.
- Account security: setting up the first authenticator now hands out the 10 recovery codes immediately (save, download or copy before continuing). Choosing a recovery code at sign-in or in the "Confirm your identity" prompt explains where the codes come from and what to do without them, with the toggle link on its own line. After signing in, accounts with two-step sign-in and no (or three or fewer) recovery codes get a reminder. The codes file is now `ovi-recovery-codes.txt`.
- Offline (Phase 4b, AC-07): Taken and Skipped can be recorded offline from the dose list, with the same questions as online. The action is saved on the device (encrypted, per account) before anything is shown; the card then shows "Taken — pending sync" with the last confirmed status and no second Taken, Skipped, Claim or Correct button, plus a link to Sync. On reconnect, sign-in or every 30 seconds while online, waiting actions are sent oldest first with their original request key, dose version and recorded time; the server's answer removes them, or marks them "needs review" with a plain reason (never resent; discard asks for confirmation). Actions older than seven days need review. Signing out warns about and deletes unsent actions.
- Branding: the app is now **Ovi** with the Care ring mark (provisional until the trademark check). New favicon (light and dark), touch and app icons, lower-case "ovi" wordmark in the sidebar and sign-in header, "Ovi" in page title, footers, emails, the API docs page, the recovery codes file and the authenticator label for new enrolments (existing authenticators keep working under their old label). A loading screen with the Care ring turning around its centre shows while the app script loads, while the session is checked and while a care workspace opens; it stays still with reduced motion. Infrastructure names are unchanged.
- Offline (Phase 4a fix): a lost internet connection is detected even when the browser still reports "online" (Wi-Fi or hotspot up without internet). A request that cannot reach the server, including the 5-second sync check, switches to the offline view and keeps the snapshot instead of showing "Workspace unavailable"; a health check every 10 seconds (`/health/live`) returns to online when the server answers. The Vite dev proxy also forwards `/health`.
- Offline (Phase 4a, AC-06): losing the connection no longer blanks the workspace. The last authorized snapshot stays in memory, read-only, with an "Offline · read-only, last synced …" banner: Overview (SOS), Team (roster with name, role and relationship; no invite, role, remove or leave controls) and today's doses with their last confirmed status. Other sections say they need a connection. Nothing is written to storage; the view locks with the session (about 15 minutes without a refresh) and never shows records older than 24 hours. Reconnecting rechecks circles and replaces the snapshot; revoked access clears it.
- Account security (REST 2.14.0): the in-app "Confirm your identity" prompt accepts a recovery code, like sign-in ("Lost your phone? Use a recovery code"); `POST /auth/mfa/step-up` takes `recoveryCode` instead of `code`, uses it up and marks the session as recently confirmed. After a recovery-code sign-in, Account security opens with "Replace your authenticator" already started. The `MFA_RECOVERY_CODE_USED` audit row records `purpose` (`SIGN_IN` or `STEP_UP`).
- Account security (REST 2.13.0): change display name and password while signed in (password change signs out other devices and keeps this one); ten single-use MFA recovery codes, shown once and stored as hashes, usable at sign-in when the authenticator is unavailable; replace the authenticator on a new phone; "Delete account" files a privacy deletion request reviewed by the operator. Account-level audit rows for each change.
- Privacy: requests are now fulfilled. An operator reviews them with `npm run privacy-admin` (list, show, review, reject, resolve, `--dry-run`); access and export requests become a JSON download in the Privacy panel for 72 hours (REST 2.12.0 `GET /privacy-requests/{requestId}/export`, request fields `resolvedAt`, `note`, `exportAvailableUntil`); deletion soft-deletes the account (disabled, signed out everywhere, authenticator removed, memberships ended with open handovers released, invitations revoked; refused while the account is the only admin of a circle with members); rectify corrects the display name; withdrawal freezes the chosen circle (`CONSENT_REQUIRED`). All operator writes are audited as SYSTEM. The deleted account is soft-deleted like every other record: hidden from reads and outside unique indexes, so its e-mail can register again; stored records remain (pilot decision).
- Data: soft delete is the only delete and behaves as a real delete everywhere. Every unique index ignores soft-deleted documents (`isDeleted: false` partial filter), deletes record `deletedAt`, startup backfills `isDeleted` on documents that predate it and migrates unique indexes from their previous definition.
- QA: the devices operations assertion expects 501 NOT_IMPLEMENTED (the Phase 0.1 behaviour) instead of 503.
- QA: sign-in and registration visual baselines refreshed to the pilot copy (QA-VIS-01); unit coverage gate raised to lines 52% / branches 87% / functions 60%.
- Security: key ring with one derived key per purpose (access tokens, authenticator secrets, invite codes, invite binding, cursors, rate-limit counters, verification codes, Redis throttle) instead of the raw `JWT_SECRET` everywhere; ciphertexts, bound invites and access tokens carry a key id; optional `JWT_SECRET_PREVIOUS` keeps old values readable during a rotation; `npm run reseal` (`--dry-run` to preview) re-encrypts stored secrets under the current key. Legacy values stay readable; access tokens issued before the deploy are refreshed transparently.
- CI: GitHub Actions `checkout`, `setup-node` and `upload-artifact` moved from v4 to v7 in every workflow (removes the deprecated Node 20 annotation).
- API: unexpected failures are logged with request id, error class, safe code and stack frames (never the message, which can quote document values); unmatched `/api/v2` paths return 404 RESOURCE_NOT_FOUND instead of 503; device registration (`/devices`) returns 501 NOT_IMPLEMENTED (out of pilot scope).
- Notifications: opt-in email digests of inbox notifications (dose reminders and alerts, handover reminders, escalations), sent by the scheduled reconcile job, only for still-visible items, with no names or health details, exactly-once claims, bounded retries and a reserved share of the daily budget for account codes; Account security gains Email notifications (REST 2.11.0 `/account/notification-preferences`).
- Lists: sort (newest/oldest) and filters on every listing through one shared toolbar: doses, regimens (name search), vault, timeline and audit trail (type and date range), notifications (state), team roster, invitations, join requests, privacy requests and task notes (REST 2.10.0); cursors bound to their filters; audit log now honours `from`/`to`.
- Data: all collections get createdAt/updatedAt (Mongoose timestamps), createdBy/updatedBy (request actor from the token) and isDeleted (default false, excluded from every query; deletes are soft) through one audited data layer, with no query call-site changes.
- Handovers: newest-first by default with sort and filter toolbar (REST 2.9.0 `sort`, `type`); prerequisite documents chosen from a checkbox list with an empty-state hint; restyled checklist save bar.
- Fixed: handover completion no longer accepts typed evidence IDs (caused 400 INVALID_REQUEST); evidence comes only from vault uploads and can be removed before confirming.
- Handovers: checklist ticks are kept as a local draft across tab switches and saved with one request via Save checklist (`PATCH /tasks/{taskId}/checklist`, REST 2.8.0); Discard and unsaved-change count; drafts cleared on sign-out.
- Pilot: document vault on the hosted pilot with the owner's S3 bucket and an explicit synthetic-only `VAULT_SCANNER=none` policy (no ClamAV on the free host); files marked NOT_SCANNED, upload notice, REST 2.7.0 `virusScanning`.
- Pilot: Resend code with a 60-second countdown and server-enforced cooldown (`POST /auth/verify/resend`, REST 2.6.0); caregivers no longer have a relationship field in invites, member editing or responses.
- Pilot Phase 2: self-service email verification and password reset through Resend or Brevo (HTTPS, no new dependency), opt-in invited-address allowlist, generic responses with background delivery, persistent daily send budget, shared challenge service for routes and operator CLI, updated sign-in copy, 20 unit cases, one mocked browser case and integration case QA-ID-04. REST 2.5.0: verify requires the latest registration's password (account pre-hijack defense). Health data stays synthetic.
- Phase 2: add MongoDB outage recovery, interrupted dose acknowledgement and real scanner timing tests.
- Phase 2: add isolated Toxiproxy storage/scanner failure recovery and late-write transaction rollback tests.
- Phase 2: add isolated HTTP vault workflows against Moto, ClamAV and MongoDB, retaining the production bucket guard.
- Phase 2: replace inconsistent S3Mock version-deletion emulation with Moto and retain strict deleted-version HEAD/GET assertions.
- Phase 2 started: isolated S3Mock/ClamAV service tests, reusable guarded object storage operations and private-bucket regression checks.
- Hardened browser response headers and implemented evidence-specific ZAP baseline review without suppressing genuine or new security findings.
- Fixed scanner cleanup permissions, reviewed exact fictional secret fingerprints, and hardened the disposable MongoDB QA container with OS security updates and removal of unused CLI tooling.
- Phase 1: repair synthetic Atlas test fixtures and add free Gitleaks, Semgrep CE, Trivy and ZAP security gates with isolated scan targets and logs.
- Added single-command isolated synthetic full QA with MongoDB replica-set API tests, real browser workflows, cross-browser regression, load smoke, security checks and unified reports. Production acceptance remains open.
- Added MongoDB transactional outbox refresh publication, per-user/group opaque signals, authenticated sync-status polling and rule tests. Socket.IO, Redis/BullMQ and live delivery acceptance remain pending.
- Added bounded, authenticated PNG/JPEG canvas preview for the vault, with format preflight and regression tests; PDF and WebP remain download-only. Corrected privacy-request lint and formatting issues.
- Added authenticated privacy-request intake, own-request history, signed pagination, idempotent creation and account/onboarding UI. Staff review and fulfillment remain pending.
- Added schedule-version-checked in-app dose reminders and operator-assisted synthetic password reset with session revocation and preserved MFA; added regression checks. Real delivery and identity proof remain pending.
- Added revision-scoped handover SLA, reminder and overdue inbox alerts with transactional dedupe receipts, authorization checks, readable labels and rule tests. External delivery remains pending.
- Added opt-in local Swagger UI from the canonical OpenAPI contract, Nodemon API/worker restart, concurrently development commands, Node test watch/coverage, read-only API smoke checks and isolated Playwright desktop/mobile browser tests. Tooling is isolated from runtime dependencies; full live integration and release gates remain pending.
- Completed the remaining nine API route/service migrations; all 24 original server implementations now use strict erasable TypeScript with `.mjs` compatibility entry points. Added Express typing and two route-mount/HTTP rejection smoke tests. Verified 60/60 tests, lint, strict types, formatting, contract checks and build in CI run 48314558070.
- Replaced untyped frontend records with generated API types and structural validation; resolved all reported ESLint violations; migrated 15 of 24 server implementations to strict TypeScript, with nine API route/service modules remaining. Added contract generation/drift checks and four response/projection tests. Node 22.18.0+ required.
- Established ES2024 lint/format/typecheck standards, pre-commit hooks, syntax checks and typed authentication response boundaries; formatted active application, committed npm-generated lockfile, corrected initial TypeScript errors and verified 54 unit tests and Vite build; frontend strict lint cleanup subsequently resolved.
- Added optional private versioned S3 vault, ClamAV checks, metadata/download/search/sharing/archive/restore, handover evidence and prescription links, document timeline/count and opt-in retention cleanup. REST revision 2.4.0.
- Restored prototype timeline/audit panels, added source-authorized historical details and activity filter, and made sidebar navigation independently scrollable for short viewports. REST revision 2.3.0.
- Added own notification inbox for authorized task and missed-dose events with scoped mark-as-read; aligned new outbox event names with AsyncAPI.
- Added handover lifecycle, regimen management and rolling schedule generation, dose claim/release/correction/PRN, timeline/audit and emergency notes, local Atlas reconciliation process and corresponding UI. No external push, vault or durable offline support yet.
- Guided first-circle onboarding, conditional MFA sign-in, SOS allergies/conditions and synthetic contact confirmation, creator-only encrypted invite code retrieval with one row display, existing transparent logo and favicon. REST revision 2.2.0.
- Separated public authentication and session-restoration screens from the signed-in workspace; validate fixture tokens before opening workspace.
- Fixed eight reported group UX issues: replace lost invite secret, MFA step-up/session retry, join navigation, admin applicant identity, consent checkbox alignment, revoked group selection, floating error and success feedback. REST specification revision 2.1.0; existing v2 URLs retained.
- Added synthetic group profile/contact editing, hashed invitations, bound redemption and multi-use approval, membership role changes/removal/leave/admin promotion, assignment cleanup and Team/Overview UI.
- Added local, scannable authenticator enrollment QR with manual-key fallback and QR decoding regression tests; existing MFA backend unchanged.
- Added synthetic account registration, operator-issued verification, password sign-in, authenticator MFA, refresh rotation, logout/logout-all and initial group creation with linked UI and tests.
- Selected MongoDB Atlas as the managed database; replaced local replica-set setup with TLS SRV configuration, synthetic database guardrails and configuration tests.
- Added isolated Express/MongoDB staging API and React workspace for scoped reads, dose acknowledgments and checklist changes.
- Added transaction fence, version/idempotency checks, audit/outbox intent and rule tests; runtime verification pending.
- No production release, final branding, contract version change or audit closure claimed.

## v2.2.0 — Consolidated project baseline (2026-12-08)
- Unified six active specifications; retained REST and event contracts.
- Responsive seven-screen redesign with consistent navigation, emergency SOS, dose cards, team and sync states.
- Packaged reference prototype, QA evidence, original inputs, historical releases and unapproved logo concepts.
- Packaging does not change runtime behavior or wire versions.

## v2.1 — Offline bug fixes
- Read-only cached team visibility while offline.
- Pending dose status overlay, duplicate CTA prevention, reconnect conflict handling.

## v2.0 — Architecture and QA remediation
- 78 audit findings mapped to proposed specification fixes and acceptance tests.
- Versioned state transitions, per-group RBAC, reliable event/sync design, privacy and worker safeguards.
- Local interactive reference implementation and domain tests, not a production backend.

## v1.0 — Original design
- Original PRD/FSD, technical schema, API/events contract and React prototype.

## Real infrastructure QA candidate (unreleased)

- Add guarded retained Atlas/S3 execution, a private test-account manifest and a protected
  manually triggered CI job; retain existing disposable development QA.
- Adapt recovery and storage suites without deleting retained run databases or backup objects.
- Add parallel targeted real QA, independent reports and an explicit final regression trigger.
- Default to real Atlas/S3; offline local mode is explicit. Defer all performance profiles.
- Implement isolated TLS-transparent real fault routing; live validation and provider election
  remain outstanding. No emulator fallback.

- Reuse allowlisted persistent Atlas database slots, verify existing indexes and create only
  missing indexes; scope destructive background operations to current run groups and guard
  slot reuse with exclusive leases. Existing databases and records are retained.
